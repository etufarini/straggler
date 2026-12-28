use super::super::profile::MIN_CONTEXT;
use super::*;
use std::time::Duration;

impl Runtime {
    pub(super) async fn bot_model(&self) -> Result<(crate::model::ServerDetails, String, String)> {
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
            let mut body =
                Value::Object(crate::generation::parameters(&settings, None, None, None)?);
            body["messages"] = json!([{"role":"user","content":prompt}]);
            body["stream"] = json!(false);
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
                crate::model::apply_local_reasoning(&mut body, &settings.chat_reasoning, effort);
            }
            let request = async {
                let mut response = self
                    .client
                    .post(format!("{url}/v1/chat/completions"))
                    .timeout(Duration::from_secs(300))
                    .json(&body)
                    .send()
                    .await
                    .map_err(|_| "The local model did not respond.")?;
                if !response.status().is_success() {
                    return Err(format!(
                        "Local model returned HTTP {}.",
                        response.status().as_u16()
                    ));
                }
                let mut bytes = Vec::new();
                while let Some(chunk) = response
                    .chunk()
                    .await
                    .map_err(|_| "Incomplete local response.")?
                {
                    if bytes.len() + chunk.len() > 1024 * 1024 {
                        return Err("Local response exceeded the size limit.".into());
                    }
                    bytes.extend(chunk);
                }
                let value: Value =
                    serde_json::from_slice(&bytes).map_err(|_| "Invalid local response.")?;
                if value["choices"][0]["finish_reason"] == "length" {
                    return Err("Model output was cut short.".into());
                }
                value["choices"][0]["message"]["content"]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or("Missing local answer.".into())
            };
            tokio::select! {biased; _=token.cancelled()=>continue,result=request=>return result}
        }
    }
}
