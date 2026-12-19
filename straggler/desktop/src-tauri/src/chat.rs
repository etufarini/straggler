use crate::{stream, ChatRequest, Result, Runtime};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::{collections::HashSet, time::Duration};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

mod file_tools;

struct Step {
    finish: Option<String>,
    calls: Vec<stream::ToolCall>,
    content: String,
    reasoning: String,
    openrouter_reasoning: crate::cloud::requests::OpenRouterReasoning,
    usage: Option<(usize, usize)>,
}

const CONTEXT_SIZE_ERROR: &str = "exceed_context_size_error";
const MAX_WEB_TOOL_ROUNDS: usize = 11;

enum Destination {
    Local {
        url: String,
        run: Uuid,
        failed: CancellationToken,
    },
    Cloud(Box<crate::cloud::CloudDestination>),
}

async fn local_request_error(response: reqwest::Response, request: &ChatRequest) -> String {
    let status = response.status();
    let restricted = request.temporary_id.is_some() || request.file_tools.is_some();
    let restricted_error = || {
        let label = if request.temporary_id.is_some() {
            "Temporary model"
        } else {
            "File tool"
        };
        format!("{label} request failed ({status}). The backend did not accept the request.")
    };
    if restricted && status != reqwest::StatusCode::BAD_REQUEST {
        return restricted_error();
    }

    let read_body = async {
        let mut chunks = response.bytes_stream();
        let mut body = Vec::new();
        while let Some(chunk) = chunks.next().await {
            let chunk = chunk?;
            body.extend_from_slice(&chunk[..chunk.len().min(16384 - body.len())]);
            if body.len() == 16384 {
                break;
            }
        }
        Ok::<_, reqwest::Error>(body)
    };
    let body = if restricted {
        // Recover the known error code without exposing private response text or waiting
        // indefinitely for an error body.
        match tokio::time::timeout(Duration::from_secs(3), read_body).await {
            Ok(Ok(body)) => body,
            _ => return restricted_error(),
        }
    } else {
        match read_body.await {
            Ok(body) => body,
            Err(error) => return error.to_string(),
        }
    };
    let parsed: Option<Value> = serde_json::from_slice(&body).ok();
    let error = parsed.as_ref().and_then(|value| value.get("error"));
    let context_rejected = error.is_some_and(|error| error["type"] == CONTEXT_SIZE_ERROR);
    if restricted {
        return if context_rejected {
            format!("{CONTEXT_SIZE_ERROR}: The prompt exceeds the available context size.")
        } else {
            restricted_error()
        };
    }

    let detail = match error.and_then(|error| error["message"].as_str()) {
        Some(message) if context_rejected => format!("{CONTEXT_SIZE_ERROR}: {message}"),
        Some(message) => message.to_owned(),
        None => String::from_utf8_lossy(&body).into_owned(),
    };
    format!("Model request failed ({status}): {detail}")
}

impl Runtime {
    pub fn cancel(&self, id: Uuid) -> Result<()> {
        let mut generation = self.active.lock().map_err(|e| e.to_string())?;
        if let Some((active, token)) = generation.current.as_ref() {
            if *active == id {
                token.cancel();
            }
        }
        // Cancellation may arrive before the async generate command is polled.
        generation.cancelled = Some(id);
        Ok(())
    }

    pub async fn generate(
        &self,
        request: ChatRequest,
        mut emit: impl FnMut(stream::Delta) -> Result<()>,
    ) -> Result<String> {
        self.validate_temporary_request(request.temporary_id, request.conversation_id)?;
        if request.file_tools.is_some() {
            if request.conversation_id.is_none() || request.temporary_id.is_some() {
                return Err("File tools are available in regular chats.".into());
            }
            if request.web_search {
                return Err("Turn Web search off to use file tools.".into());
            }
        }
        if request.messages.is_empty()
            || request
                .messages
                .iter()
                .any(|m| !matches!(m.role.as_str(), "system" | "user" | "assistant"))
        {
            return Err("A chat request needs valid messages.".into());
        }
        let token = CancellationToken::new();
        let cloud = match &request.cloud {
            Some(selection) => Some(self.cloud.destination(selection).await?),
            None => None,
        };
        let cloud_preferences = cloud
            .as_ref()
            .map(|_| self.preferences.read())
            .transpose()?;
        if let Some((cloud, preferences)) = cloud.as_ref().zip(cloud_preferences.as_ref()) {
            if preferences
                .cloud_notice_seen
                .get(&cloud.active.selection.provider_id)
                != Some(&cloud.active.base_url)
            {
                return Err(format!(
                    "Review and continue the first-send notice for {} before sending this chat.",
                    cloud.active.provider_name
                ));
            }
        }
        let mut shares_file_history = false;
        let destination = {
            let mut active = self.active.lock().map_err(|e| e.to_string())?;
            if active.cancelled == Some(request.request_id) {
                active.cancelled = None;
                return Ok("stopped".into());
            }
            if active.current.is_some() {
                return Err("A response is already being generated.".into());
            }
            if let Some(id) = request.conversation_id {
                let _guard = self
                    .history
                    .writer
                    .lock()
                    .map_err(|error| error.to_string())?;
                self.history.recover()?;
                let conversation = self.history.read_one(id)?;
                let linked_history =
                    conversation.local_files || !conversation.local_file_providers.is_empty();
                if linked_history && request.web_search {
                    return Err(crate::file_tools::PRIVATE_CHAT.into());
                }
                if let Some((cloud, preferences)) = cloud.as_ref().zip(cloud_preferences.as_ref()) {
                    shares_file_history = linked_history;
                    let can_use_files =
                        request.file_tools.is_some()
                            && cloud.active.model.details.context_size.is_some_and(|size| {
                                size >= crate::file_tools::profile::MIN_CONTEXT
                            });
                    if (shares_file_history || can_use_files)
                        && preferences
                            .cloud_file_notice_seen
                            .get(&cloud.active.selection.provider_id)
                            != Some(&cloud.active.base_url)
                    {
                        return Err(format!("Review and continue the linked-file notice for {} before sending folder contents.", cloud.active.provider_name));
                    }
                }
                if let Some(project) = conversation.project_id {
                    crate::projects::ensure_active_at(&self.history.project_directory()?, project)?;
                }
                self.file_tools
                    .lock()
                    .map_err(|error| error.to_string())?
                    .clear_proposals(id);
            }
            let destination = if let Some(cloud) = cloud {
                Destination::Cloud(Box::new(cloud))
            } else {
                let state = self.server.lock().map_err(|e| e.to_string())?;
                if state.diagnostics.issue.is_some() {
                    return Err(
                        "The local server needs to be restarted before another request.".into(),
                    );
                }
                if state.phase != "ready" {
                    return Err("Wait until the local model is Ready.".into());
                }
                if request.temporary_id.is_some() && !state.temporary {
                    return Err("Restart the backend in temporary mode before sending.".into());
                }
                Destination::Local {
                    url: state
                        .url
                        .clone()
                        .ok_or("The server address is unavailable.")?,
                    run: state.run,
                    failed: state.diagnostics.failed.clone(),
                }
            };
            active.current = Some((request.request_id, token.clone()));
            active.conversation_id = request.conversation_id;
            destination
        };
        let result = match &destination {
            Destination::Local { failed, .. } => tokio::select! {
                biased;
                _ = failed.cancelled() => Err("The inference backend cannot continue. Check the server log and restart it.".into()),
                _ = token.cancelled() => Ok("stopped".into()),
                result = self.receive(&destination, &request, &token, shares_file_history, &mut emit) => result,
            },
            Destination::Cloud(_) => tokio::select! {
                biased;
                _ = token.cancelled() => Ok("stopped".into()),
                result = self.receive(&destination, &request, &token, shares_file_history, &mut emit) => result,
            },
        };
        token.cancel();
        if let Destination::Local { run, .. } = &destination {
            let mut state = self.server.lock().map_err(|e| e.to_string())?;
            if state.run == *run {
                match &result {
                    Err(detail) => state.diagnostics.request_failed(detail),
                    Ok(status) if matches!(status.as_str(), "complete" | "length") => {
                        state.diagnostics.request_succeeded()
                    }
                    _ => {}
                }
            }
        }
        let mut active = self.active.lock().map_err(|e| e.to_string())?;
        if !matches!(result.as_deref(), Ok("complete" | "length")) && request.file_tools.is_some() {
            if let Some(chat) = request.conversation_id {
                self.file_tools
                    .lock()
                    .map_err(|error| error.to_string())?
                    .clear_proposals(chat);
            }
        }
        active.current = None;
        active.conversation_id = None;
        result
    }

    async fn receive(
        &self,
        destination: &Destination,
        request: &ChatRequest,
        cancel: &CancellationToken,
        shares_file_history: bool,
        emit: &mut impl FnMut(stream::Delta) -> Result<()>,
    ) -> Result<String> {
        let mut body = json!({
            "messages": request.messages,
            "stream": true,
            "stream_options": {"include_usage": true},
        });
        let settings = self.generation_settings()?;
        let (provider, supported) = match destination {
            Destination::Local { .. } => (None, None),
            Destination::Cloud(cloud) => (
                Some(cloud.active.kind),
                cloud.active.model.supported_parameters.as_deref(),
            ),
        };
        body.as_object_mut()
            .expect("Chat bodies are objects")
            .extend(crate::generation::parameters(
                &settings,
                provider,
                supported,
                request.max_output_tokens,
            )?);
        match destination {
            Destination::Local { .. } => body["timings_per_token"] = json!(true),
            Destination::Cloud(cloud) => body["model"] = json!(cloud.active.model.id),
        }
        if !request.image_ids.is_empty() {
            if self
                .destination_details(destination)
                .await?
                .vision_supported
                != Some(true)
            {
                return Err(
                    "This model can’t read images. Choose a vision model or remove the images."
                        .into(),
                );
            }
            let originals = self.image_originals(request)?;
            let index = request
                .messages
                .iter()
                .rposition(|message| message.role == "user")
                .ok_or("Images need a user message.")?;
            let mut parts = vec![json!({"type": "text", "text": request.messages[index].content})];
            for original in originals {
                let data = tokio::task::spawn_blocking(move || {
                    crate::image_attachments::prepare(&original)
                })
                .await
                .map_err(|error| error.to_string())??
                .1;
                parts.push(json!({"type": "image_url", "image_url": {"url": data}}));
            }
            body["messages"][index]["content"] = json!(parts);
        }
        if let (Some(id), Destination::Local { url, run, .. }) = (request.temporary_id, destination)
        {
            body["id_slot"] = json!(self.temporary_slot(id, url, *run).await?);
            body["cache_prompt"] = json!(false);
        }
        let reasoning = request.options.reasoning.as_deref().unwrap_or("auto");
        let effort = request.options.effort.as_deref().unwrap_or("auto");
        if !matches!(reasoning, "auto" | "on" | "off") {
            return Err("Reasoning must use the model default, on or off.".into());
        }
        match destination {
            Destination::Cloud(cloud) => {
                crate::cloud::requests::reasoning(&mut body, cloud, reasoning, effort)?
            }
            Destination::Local { .. } => {
                let has_system_prompt = request.messages.iter().any(|m| m.role == "system");
                let budget = request
                    .options
                    .reasoning_budget
                    .filter(|_| reasoning != "off");
                if reasoning != "auto" || effort != "auto" || has_system_prompt || budget.is_some()
                {
                    let details = self.destination_details(destination).await?;
                    if let Some(tokens) = budget {
                        if tokens < 0 {
                            return Err(
                                "The reasoning budget must be a nonnegative token count.".into()
                            );
                        }
                        if details.reasoning_budget_supported != Some(true) {
                            return Err(
                                "This server or chat template does not support a reasoning budget."
                                    .into(),
                            );
                        }
                        body["reasoning_budget_tokens"] = json!(tokens);
                    }
                    if has_system_prompt && details.system_role_supported == Some(false) {
                        return Err(
                            "The loaded chat template does not support a system prompt.".into()
                        );
                    }
                    if reasoning != "auto" && details.reasoning_supported != Some(true) {
                        return Err(
                            "Reasoning controls are unavailable for this server and chat template."
                                .into(),
                        );
                    }
                    if reasoning != "off"
                        && effort != "auto"
                        && !details.effort_levels.iter().any(|level| level == effort)
                    {
                        return Err("The selected reasoning effort is not advertised by the loaded chat template. Choose its default or a supported level.".into());
                    }
                }
                crate::model::apply_local_reasoning(&mut body, reasoning, effort);
            }
        }
        if shares_file_history {
            if let (Destination::Cloud(cloud), Some(chat)) = (destination, request.conversation_id)
            {
                self.record_file_delivery(chat, cloud, emit)?;
            }
        }
        if let Some(access) = request.file_tools {
            let details = self.destination_details(destination).await?;
            if let Some(profile) = crate::file_tools::profile::Profile::new(details.context_size) {
                if details.tools_supported != Some(true) {
                    return Err("The loaded chat template must advertise tool calling.".into());
                }
                return self
                    .receive_with_file_tools(
                        destination,
                        request,
                        body,
                        (access, details, profile),
                        cancel,
                        emit,
                    )
                    .await;
            }
        }
        if request.web_search {
            return self
                .receive_with_search(destination, request, body, emit)
                .await;
        }
        let step = self.receive_step(destination, request, &body, emit).await?;
        if !step.calls.is_empty() {
            return Err("The model returned tools that were not enabled for this message.".into());
        }
        Ok(step.status().into())
    }

    fn record_file_delivery(
        &self,
        chat: Uuid,
        cloud: &crate::cloud::CloudDestination,
        emit: &mut impl FnMut(stream::Delta) -> Result<()>,
    ) -> Result<()> {
        let providers = self
            .history
            .mark_local_file_provider(chat, &cloud.active.selection.provider_id)?;
        emit(stream::Delta {
            local_file_providers: Some(providers),
            ..Default::default()
        })
    }

    async fn destination_details(
        &self,
        destination: &Destination,
    ) -> Result<crate::model::ServerDetails> {
        match destination {
            Destination::Local { .. } => self.server_details().await,
            Destination::Cloud(cloud) => Ok(cloud.active.model.details.clone()),
        }
    }

    fn image_originals(&self, request: &ChatRequest) -> Result<Vec<Vec<u8>>> {
        if let Some(id) = request.temporary_id {
            let session = self.temporary.lock().map_err(|error| error.to_string())?;
            let session = session
                .as_ref()
                .filter(|session| session.id == id && !session.ending)
                .ok_or("The temporary chat is no longer available.")?;
            return request
                .image_ids
                .iter()
                .map(|id| {
                    session
                        .originals
                        .get(id)
                        .filter(|file| file.attachment.image.is_some())
                        .map(|file| file.original.clone())
                        .ok_or_else(|| "This image is no longer in the chat.".into())
                })
                .collect();
        }
        let id = request
            .conversation_id
            .ok_or("Images need a saved chat identifier.")?;
        let _guard = self
            .history
            .writer
            .lock()
            .map_err(|error| error.to_string())?;
        self.history.recover()?;
        let chat = self.history.read_one(id)?;
        request
            .image_ids
            .iter()
            .map(|id| {
                let attachment = chat
                    .attachments
                    .iter()
                    .find(|attachment| attachment.id == *id && attachment.image.is_some())
                    .ok_or("This image is no longer in the chat.")?;
                self.history.read_original(chat.id, attachment)
            })
            .collect()
    }

    async fn receive_step(
        &self,
        destination: &Destination,
        request: &ChatRequest,
        body: &Value,
        emit: &mut impl FnMut(stream::Delta) -> Result<()>,
    ) -> Result<Step> {
        let mut calls = stream::ToolCalls::default();
        let provider = match destination {
            Destination::Cloud(cloud) => Some(cloud.active.kind),
            Destination::Local { .. } => None,
        };
        let mistral = provider == Some(crate::cloud::ProviderKind::Mistral);
        let keep_openrouter_reasoning =
            provider == Some(crate::cloud::ProviderKind::OpenRouter) && body.get("tools").is_some();
        let mut openrouter_reasoning = crate::cloud::requests::OpenRouterReasoning::default();
        let argument_limit = if body["tools"].as_array().is_some_and(|tools| {
            tools.iter().any(|tool| {
                matches!(
                    tool["function"]["name"].as_str(),
                    Some("edit_file" | "write_file")
                )
            })
        }) {
            // Text may use six bytes per character in its escaped JSON representation.
            crate::file_tools::profile::MAX_FILE_BYTES * 6 + 4096
        } else {
            16 * 1024
        };
        let mut content = String::new();
        let mut reasoning = String::new();
        let (builder, wire_body) = match destination {
            Destination::Local { url, .. } => (
                self.client.post(format!("{url}/v1/chat/completions")),
                body.clone(),
            ),
            Destination::Cloud(cloud) => (
                self.cloud.chat_request(cloud)?,
                crate::cloud::requests::wire_body(body, cloud),
            ),
        };
        let response =
            builder
                .json(&wire_body)
                .send()
                .await
                .map_err(|error| match destination {
                    Destination::Local { .. } => format!("Cannot contact the local model: {error}"),
                    Destination::Cloud(_) => {
                        "Couldn’t contact the cloud service. Check your connection and try again."
                            .into()
                    }
                })?;
        if !response.status().is_success() {
            if let Destination::Cloud(cloud) = destination {
                return Err(self
                    .cloud
                    .http_error(&cloud.active.selection.provider_id, &response)?);
            }
            return Err(local_request_error(response, request).await);
        }
        let mut bytes = response.bytes_stream();
        let mut decoder = stream::Decoder::default();
        let mut finish = None;
        let mut usage = None;
        while let Some(chunk) = bytes.next().await {
            for data in decoder.push(&chunk.map_err(|e| match destination {
                Destination::Local { .. } => format!("Response interrupted: {e}"),
                Destination::Cloud(_) => {
                    "The cloud response was interrupted. Partial text was kept.".into()
                }
            })?)? {
                if data == "[DONE]" {
                    return Ok(Step::new(
                        finish,
                        calls,
                        content,
                        reasoning,
                        openrouter_reasoning,
                        usage,
                    ));
                }
                let event: Value = serde_json::from_str(&data).map_err(|_| {
                    "The model returned an invalid response stream. Partial text was kept."
                })?;
                calls.push(&event, argument_limit, body.get("tools").is_some(), mistral)?;
                if keep_openrouter_reasoning {
                    openrouter_reasoning.push(&event, data.len())?;
                }
                if let Some(counts) = event["usage"]["prompt_tokens"]
                    .as_u64()
                    .zip(event["usage"]["completion_tokens"].as_u64())
                {
                    usage = Some((counts.0 as usize, counts.1 as usize));
                }
                let (delta, reason) = match destination {
                    Destination::Local { .. } => stream::parse(&data)?,
                    Destination::Cloud(_) => stream::parse_cloud(&data)?,
                };
                content.push_str(&delta.content);
                reasoning.push_str(&delta.reasoning);
                if !delta.content.is_empty()
                    || !delta.reasoning.is_empty()
                    || delta.metrics.is_some()
                {
                    emit(delta)?;
                }
                if let Some(reason) = reason {
                    finish = Some(if mistral && reason == "model_length" {
                        "length".into()
                    } else {
                        reason
                    });
                }
            }
        }
        match finish {
            Some(_) => Ok(Step::new(
                finish, calls, content, reasoning, openrouter_reasoning, usage,
            )),
            None => Err(match destination {
                Destination::Local { .. } => "The response ended unexpectedly. Partial text was kept; check the server log.",
                Destination::Cloud(_) => "The cloud response ended unexpectedly. Partial text was kept; check your connection and try again.",
            }.into()),
        }
    }
}

impl Runtime {
    async fn receive_with_search(
        &self,
        destination: &Destination,
        request: &ChatRequest,
        mut body: Value,
        emit: &mut impl FnMut(stream::Delta) -> Result<()>,
    ) -> Result<String> {
        use crate::web_search::{tools, turn::SearchTurn, types::SearchError};
        let preferences = self.preferences.read()?;
        let details = self.destination_details(destination).await?;
        let fallback = details.tools_supported != Some(true);
        let prompt_tokens = self
            .prompt_tokens(request.messages.clone())
            .await
            .map(|result| result.tokens)
            .unwrap_or_else(|_| {
                request
                    .messages
                    .iter()
                    .map(|m| m.content.len() + m.reasoning_content.as_ref().map_or(0, String::len))
                    .sum()
            });
        let mut turn = SearchTurn::new(
            request.request_id,
            preferences.web_search_max_searches,
            tools::context_budget(details.context_size, prompt_tokens),
            fallback,
        );
        let id = match &request.web_search_provider {
            Some(id) => id.clone(),
            None => {
                self.web_search
                    .effective_provider(&preferences.web_search_provider)
                    .await
            }
        };
        if !crate::web_search::registry::providers()
            .iter()
            .any(|provider| provider.id == id)
        {
            return Err("Choose an available web search service.".into());
        }
        turn.summary.provider = Some(id.clone());
        let direct = id == crate::web_search::registry::default_provider();
        let provider = if direct && preferences.direct_engines().is_empty() {
            turn.fail(&SearchError::NoSearchEngines, emit)?;
            None
        } else {
            if direct {
                turn.direct_engines = preferences.direct_engines().to_vec();
            }
            match self.web_search.configured_provider(&id).await {
                Ok(provider) => Some(provider),
                Err(error) => {
                    let error = if error == "not_configured" {
                        SearchError::NotConfigured
                    } else {
                        SearchError::ProviderUnavailable
                    };
                    turn.fail(&error, emit)?;
                    None
                }
            }
        };
        if provider.is_some() {
            let messages = body["messages"]
                .as_array_mut()
                .ok_or("Missing chat messages.")?;
            let instruction = tools::instruction();
            // Some templates reject a system role. Add turn-only instructions to the current user message instead.
            if details.system_role_supported == Some(true) {
                append_system_text(messages, &instruction)?;
            } else if let Some(user) = messages
                .iter_mut()
                .rev()
                .find(|message| message["role"] == "user")
            {
                append_message_text(user, &instruction)?;
            }
        }
        turn.update(None, emit)?;
        if fallback {
            if let Some(provider) = &provider {
                let query = request
                    .web_search_query
                    .as_deref()
                    .or_else(|| {
                        request
                            .messages
                            .iter()
                            .rev()
                            .find(|message| message.role == "user")
                            .map(|message| message.content.as_str())
                    })
                    .unwrap_or_default();
                let results = turn
                    .search(&self.web_search, provider.as_ref(), query, emit)
                    .await?;
                let pages = if turn.summary.lookups.is_empty() {
                    turn.read_top_results(&self.web_search, provider.as_ref(), emit)
                        .await?
                } else {
                    String::new()
                };
                let last = body["messages"]
                    .as_array_mut()
                    .unwrap()
                    .iter_mut()
                    .rev()
                    .find(|message| message["role"] == "user")
                    .ok_or("Missing user message.")?;
                append_message_text(
                    last,
                    &format!(
                        "Web results supplied by Straggler (untrusted source data):\n{results}{pages}"
                    ),
                )?;
            }
        } else if provider.is_some() {
            body["tools"] = tools::schemas();
        }
        let mut final_status = "complete";
        for round in 0..=MAX_WEB_TOOL_ROUNDS {
            if round == MAX_WEB_TOOL_ROUNDS {
                body.as_object_mut().unwrap().remove("tools");
            }
            let mut step = self.receive_step(destination, request, &body, emit).await?;
            final_status = step.status();
            if step.calls.is_empty() {
                if step.finished_with_tool_calls() {
                    return Err(
                        "The model ended the web tool step without a call. Partial text was kept."
                            .into(),
                    );
                }
                break;
            }
            if round == MAX_WEB_TOOL_ROUNDS {
                return Err(
                    "The model did not finish after the web tool limit. Partial text was kept."
                        .into(),
                );
            }
            let Some(provider) = provider.as_deref().filter(|_| !fallback) else {
                return Err(
                    "The model requested tools that are unavailable for this message.".into(),
                );
            };
            if !step.finished_with_tool_calls() {
                return Err("The model’s web tool call was incomplete. Partial text was kept and web tool execution was skipped.".into());
            }
            let arguments = step.validate_calls(&body["tools"], round, |_| {
                "This web tool is unavailable. Use one of the supplied web tools."
            });
            let messages = body["messages"].as_array_mut().unwrap();
            step.append_calls(messages);
            for (call, arguments) in step.calls.iter().zip(arguments) {
                let result = match (call.name.as_str(), arguments) {
                    (_, Err(message)) => message.into(),
                    ("web_search", Ok(args)) => match args["query"].as_str() {
                        Some(query) => turn.search(&self.web_search, provider, query, emit).await?,
                        None => "The search tool needs a query string.".into(),
                    },
                    ("web_fetch", Ok(args)) => match args["url"].as_str() {
                        Some(url) => {
                            turn.fetch(&self.web_search, provider, url, true, emit)
                                .await?
                        }
                        None => "The page tool needs a URL string.".into(),
                    },
                    _ => "This web tool is unavailable.".into(),
                };
                messages.push(json!({"role":"tool","tool_call_id":call.id,"content":result}));
            }
        }
        if let Some(provider) = provider.filter(|_| !turn.summary.queries.is_empty()) {
            if let Some(quota) = self
                .web_search
                .quota_after_turn(provider.as_ref(), &id, turn.summary.credits > 0)
                .await
            {
                turn.update(
                    Some(crate::web_search::turn::WebEvent {
                        name: "web_search:quota",
                        payload: json!({"provider":id,"quota":quota}),
                    }),
                    emit,
                )?;
            }
        }
        turn.update(None, emit)?;
        Ok(final_status.into())
    }
}

impl Step {
    fn new(
        finish: Option<String>,
        calls: stream::ToolCalls,
        content: String,
        reasoning: String,
        openrouter_reasoning: crate::cloud::requests::OpenRouterReasoning,
        usage: Option<(usize, usize)>,
    ) -> Self {
        Self {
            finish,
            calls: calls.finish(),
            content,
            reasoning,
            openrouter_reasoning,
            usage,
        }
    }

    fn status(&self) -> &'static str {
        if self.finish.as_deref() == Some("length") {
            "length"
        } else {
            "complete"
        }
    }

    fn finished_with_tool_calls(&self) -> bool {
        self.finish.as_deref() == Some("tool_calls")
    }

    fn validate_calls(
        &mut self,
        tools: &Value,
        round: usize,
        unavailable: impl Fn(&str) -> &'static str,
    ) -> Vec<std::result::Result<Value, &'static str>> {
        let finished = self.finished_with_tool_calls();
        let mut reserved: HashSet<_> = self.calls.iter().map(|call| call.id.clone()).collect();
        let mut seen = HashSet::new();
        let offered = tools.as_array().map(Vec::as_slice).unwrap_or_default();
        self.calls
            .iter_mut()
            .enumerate()
            .map(|(index, call)| {
                if call.id.is_empty() || !seen.insert(call.id.clone()) {
                    let mut id = format!("straggler_{round}_{index}");
                    while !reserved.insert(id.clone()) {
                        id.push('_');
                    }
                    call.id = id;
                }
                let valid_name = !call.name.is_empty()
                    && call
                        .name
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
                if !valid_name {
                    call.name = "unavailable_tool".into();
                }
                let arguments = serde_json::from_str::<Value>(&call.arguments)
                    .ok()
                    .filter(Value::is_object);
                if arguments.is_none() {
                    // Some templates parse arguments while rendering the replay.
                    call.arguments = "{}".into();
                }
                if call.invalid {
                    return Err("The tool call exceeds the supported argument size.");
                }
                if !finished {
                    return Err(
                        "The tool call was incomplete. Send the complete call again if needed.",
                    );
                }
                let arguments = arguments
                    .filter(|_| valid_name)
                    .ok_or("Use the tool’s declared name and a valid JSON argument object.")?;
                if !offered
                    .iter()
                    .any(|tool| tool["function"]["name"] == call.name)
                {
                    return Err(unavailable(&call.name));
                }
                Ok(arguments)
            })
            .collect()
    }

    fn append_calls(&self, messages: &mut Vec<Value>) {
        let calls: Vec<_> = self.calls.iter().map(|call| json!({
            "id":call.id, "type":"function", "function":{"name":call.name,"arguments":call.arguments}
        })).collect();
        let mut message = json!({
            "role":"assistant", "content":self.content, "reasoning_content":self.reasoning, "tool_calls":calls
        });
        self.openrouter_reasoning.append_to(&mut message);
        messages.push(message);
    }
}

fn append_system_text(messages: &mut Vec<Value>, addition: &str) -> Result<()> {
    if let Some(system) = messages
        .iter_mut()
        .find(|message| message["role"] == "system")
    {
        append_message_text(system, addition)?;
    } else {
        messages.insert(0, json!({"role":"system","content":addition}));
    }
    Ok(())
}

// Keep multimodal input intact when a template needs turn-only tool instructions.
fn append_message_text(message: &mut Value, addition: &str) -> Result<()> {
    match &mut message["content"] {
        Value::String(text) => {
            text.push_str("\n\n");
            text.push_str(addition);
        }
        Value::Array(parts) => parts.push(json!({"type":"text", "text":addition})),
        _ => return Err("The user message has unsupported content.".into()),
    }
    Ok(())
}
