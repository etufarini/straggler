use super::{append_user_text, Destination};
use crate::{file_tools, stream, ChatRequest, Result, Runtime};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

const MAX_ROUNDS: usize = 10;

impl Runtime {
    pub(super) async fn receive_with_file_tools(
        &self,
        destination: &Destination,
        request: &ChatRequest,
        mut body: Value,
        access: file_tools::Access,
        cancel: &CancellationToken,
        emit: &mut impl FnMut(stream::Delta) -> Result<()>,
    ) -> Result<String> {
        let chat = request
            .conversation_id
            .ok_or("Save this chat before using file tools.")?;
        let details = self.destination_details(destination).await?;
        if details.tools_supported != Some(true) {
            return Err("The loaded chat template must advertise tool calling.".into());
        }
        let mut turn = self.start_file_tool_turn(chat, access, cancel.clone())?;
        // Send the privacy marker as soon as the native record is protected.
        emit(stream::Delta {
            file_tools: Some(file_tools::Activity::default()),
            ..Default::default()
        })?;
        let schema = file_tools::schemas(access);
        let prompt_tokens = self
            .prompt_tokens(request.messages.clone())
            .await
            .map(|report| report.tokens)
            .unwrap_or_else(|_| {
                request
                    .messages
                    .iter()
                    .map(|message| message.content.len())
                    .sum()
            });
        let mut budget =
            crate::web_search::tools::context_budget(details.context_size, prompt_tokens)
                .saturating_sub(schema.to_string().len())
                .min(16 * 1024);
        let messages = body["messages"]
            .as_array_mut()
            .ok_or("Missing chat messages.")?;
        if details.system_role_supported == Some(true) {
            if let Some(system) = messages
                .iter_mut()
                .find(|message| message["role"] == "system")
            {
                append_user_text(system, file_tools::INSTRUCTION)?;
            } else {
                messages.insert(
                    0,
                    json!({"role":"system","content":file_tools::INSTRUCTION}),
                );
            }
        } else {
            let user = messages
                .iter_mut()
                .rev()
                .find(|message| message["role"] == "user")
                .ok_or("File tools need a user message.")?;
            append_user_text(user, file_tools::INSTRUCTION)?;
        }
        body["tools"] = schema;
        body["parallel_tool_calls"] = json!(false);

        let mut reported_executions = 0;
        for round in 0..=MAX_ROUNDS {
            let allow_calls = round < MAX_ROUNDS && budget >= 512;
            if !allow_calls {
                body.as_object_mut().unwrap().remove("tools");
            }
            let step = self.receive_step(destination, request, &body, emit).await?;
            if step.status == "length" {
                return Ok(step.status);
            }
            if step.calls.is_empty() && step.finish.as_deref() == Some("stop") {
                let activity = self.finish_file_tool_turn(chat, turn)?;
                emit(stream::Delta {
                    file_tools: Some(activity),
                    ..Default::default()
                })?;
                return Ok(step.status);
            }
            if !allow_calls {
                return Err(
                    "The model did not finish within the file tool budget. Partial text was kept."
                        .into(),
                );
            }
            if step.finish.as_deref() != Some("tool_calls") || step.calls.len() != 1 {
                return Err(
                    "The model did not return one complete tool call. Partial text was kept."
                        .into(),
                );
            }
            let messages = body["messages"].as_array_mut().unwrap();
            let ids = step.append_calls(messages, round);
            let call = step.calls.into_iter().next().unwrap();
            let call_size =
                call.arguments.len() + call.name.len() + step.content.len() + step.reasoning.len();
            budget = budget.saturating_sub(call_size);
            let (next_turn, output) = tokio::task::spawn_blocking(move || {
                let output = turn.dispatch(&call.name, &call.arguments, budget.min(10 * 1024));
                (turn, output.to_string())
            })
            .await
            .map_err(|_| "The file tool could not finish.")?;
            turn = next_turn;
            if let Some(activity) = turn.execution_activity_since(reported_executions) {
                reported_executions = activity.executions.len();
                emit(stream::Delta {
                    file_tools: Some(activity),
                    ..Default::default()
                })?;
            }
            budget = budget.saturating_sub(output.len() + 128);
            messages.push(json!({"role":"tool","tool_call_id":ids[0],"content":output}));
        }
        Err("The model reached the file tool limit.".into())
    }
}
