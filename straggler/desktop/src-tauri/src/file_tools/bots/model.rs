use super::super::profile::MIN_CONTEXT;
use super::*;
use std::time::Duration;

impl Runtime {
    pub(super) fn check_bot_cloud(
        &self,
        active: &crate::cloud::ActiveCloud,
        scheduled: bool,
    ) -> Result<()> {
        if self.temporary.lock().map_err(|e| e.to_string())?.is_some() {
            return Err("Leave temporary chat before running bots.".into());
        }
        if active.model.details.context_size.unwrap_or_default() < MIN_CONTEXT {
            return Err("Choose a cloud model with a verified context of at least 64K.".into());
        }
        let preferences = self.preferences.read()?;
        let id = &active.selection.provider_id;
        if preferences.cloud_bot_notice_seen.get(id) != Some(&active.base_url)
            || (scheduled
                && preferences.cloud_automatic_bot_notice_seen.get(id) != Some(&active.base_url))
        {
            return Err("Review the cloud sharing notice in Straggler Bot first.".into());
        }
        self.cloud.check_rate_limit(id)
    }

    fn bot_cloud(&self) -> Result<Option<crate::cloud::ActiveCloud>> {
        let state = self.bots.lock()?;
        let Some(job) = &state.job else {
            return Ok(None);
        };
        if let Some(active) = &job.cloud {
            self.check_bot_cloud(active, job.scheduled)?;
        }
        Ok(job.cloud.clone())
    }

    pub(super) async fn bot_model(&self) -> Result<(crate::model::ServerDetails, String, String)> {
        if let Some(active) = self.bot_cloud()? {
            let label = format!(
                "Cloud · {} · {}",
                active.provider_name, active.selection.model_id
            );
            return Ok((active.model.details, active.base_url, label));
        }
        let details = self
            .server_details()
            .await
            .map_err(|_| "Launch a local model first.")?;
        let context = details
            .context_size
            .ok_or("Cannot verify the local context. Choose another model.")?;
        if context < MIN_CONTEXT {
            return Err(format!(
                "Straggler Bot needs a 64K context. Your model is running with {} tokens.",
                context
            ));
        }
        let server = self.server.lock().map_err(|e| e.to_string())?;
        if server.temporary {
            return Err("Leave temporary chat before running bots.".into());
        }
        if server.run != details.run_id || server.phase != "ready" || server.child.is_none() {
            return Err("The local model changed.".into());
        }
        let model = std::path::Path::new(server.model.as_deref().unwrap_or_default())
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        Ok((
            details,
            server.url.clone().ok_or("Missing server address.")?,
            model,
        ))
    }
    // Distinguish a recoverable model response from cancellation or a server restart.
    pub(super) async fn verify_bot_run(&self, run: Uuid) -> Result<()> {
        self.ready_for_bot().await?;
        if self.bot_model().await?.0.run_id != run {
            return Err("The local model changed.".into());
        }
        Ok(())
    }

    pub(super) async fn ready_for_bot(&self) -> Result<CancellationToken> {
        loop {
            {
                let active = self.active.lock().map_err(|e| e.to_string())?;
                let mut state = self.bots.lock()?;
                let job = state.job.as_mut().ok_or("Run ended.")?;
                if job.stop {
                    return Err(STOPPED.into());
                }
                job.waiting = active.current.is_some();
                if !job.paused && !job.waiting {
                    if job.token.is_cancelled() {
                        job.token = CancellationToken::new()
                    }
                    return Ok(job.token.clone());
                }
            }
            tokio::time::sleep(Duration::from_millis(150)).await
        }
    }
    pub(super) async fn bot_completion(
        &self,
        run: Uuid,
        bot: &Bot,
        prompt: String,
    ) -> Result<String> {
        self.structured_completion(run, bot, prompt, None).await
    }

    pub(super) async fn structured_completion(
        &self,
        run: Uuid,
        bot: &Bot,
        prompt: String,
        schema: Option<&Value>,
    ) -> Result<String> {
        loop {
            let token = self.ready_for_bot().await?;
            let (details, url, _) = self.bot_model().await?;
            if run != details.run_id {
                return Err("Local model changed. Run again.".into());
            }
            let mut settings = self.generation_settings()?;
            if let Some(mode) = &bot.reasoning {
                settings.chat_reasoning.clone_from(mode);
            }
            if let Some(level) = &bot.effort {
                settings.chat_reasoning_effort.clone_from(level);
            }
            let cloud = match self.bot_cloud()? {
                Some(active) => Some(self.cloud.pinned_destination(active).await?),
                None => None,
            };
            let mut body = Value::Object(crate::generation::parameters(
                &settings,
                cloud.as_ref().map(|d| d.active.kind),
                cloud
                    .as_ref()
                    .and_then(|d| d.active.model.supported_parameters.as_deref()),
                None,
            )?);
            body["messages"] = json!([{"role":"user","content":prompt}]);
            body["stream"] = json!(false);
            if let Some(destination) = &cloud {
                body["model"] = json!(destination.active.selection.model_id);
                crate::cloud::requests::reasoning(
                    &mut body,
                    destination,
                    &settings.chat_reasoning,
                    &settings.chat_reasoning_effort,
                )?;
                body = crate::cloud::requests::wire_body(&body, destination);
            } else {
                body["response_format"] = json!({"type":"json_object"});
                if let Some(schema) = schema {
                    body["response_format"]["schema"] = schema.clone();
                }
                // Use only effort levels advertised by the active local model.
                if details.reasoning_supported == Some(true) {
                    let effort = if details
                        .effort_levels
                        .contains(&settings.chat_reasoning_effort)
                    {
                        settings.chat_reasoning_effort.as_str()
                    } else {
                        "auto"
                    };
                    crate::model::apply_local_reasoning(
                        &mut body,
                        &settings.chat_reasoning,
                        effort,
                    );
                }
            }
            let request = async {
                let builder = match &cloud {
                    Some(destination) => self.cloud.chat_request(destination)?,
                    None => self.client.post(format!("{url}/v1/chat/completions")),
                };
                let mut response = builder
                    .timeout(Duration::from_secs(300))
                    .json(&body)
                    .send()
                    .await
                    .map_err(|_| "The model did not respond.")?;
                if !response.status().is_success() {
                    if let Some(destination) = &cloud {
                        return Err(self
                            .cloud
                            .http_error(&destination.active.selection.provider_id, &response)?);
                    }
                    return Err(format!(
                        "Local model returned HTTP {}.",
                        response.status().as_u16()
                    ));
                }
                let mut bytes = Vec::new();
                while let Some(chunk) = response
                    .chunk()
                    .await
                    .map_err(|_| "Incomplete model response.")?
                {
                    if bytes.len() + chunk.len() > 1024 * 1024 {
                        return Err("Model response exceeded the size limit.".into());
                    }
                    bytes.extend(chunk);
                }
                let value: Value =
                    serde_json::from_slice(&bytes).map_err(|_| "Invalid model response.")?;
                if value["choices"][0]["finish_reason"] == "length" {
                    return Err("Model output was cut short.".into());
                }
                value["choices"][0]["message"]["content"]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or("Missing model answer.".into())
            };
            tokio::select! {biased; _=token.cancelled()=>continue,result=request=>return result}
        }
    }
}
