use crate::{ChatMessage, Result, Runtime};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::OnceCell;
use uuid::Uuid;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptTokens {
    pub tokens: usize,
    pub templated: bool,
}

pub(crate) struct PromptCount {
    fingerprint: [u8; 32],
    tokens: Arc<OnceCell<usize>>,
}

impl Runtime {
    // Templates can depend on time. Only reuse counts for identical rendered bytes.
    // The server owns one entry so restarting it also discards the count.
    async fn count_rendered(&self, run: Uuid, url: &str, prompt: &str) -> Result<usize> {
        let fingerprint = Sha256::digest(prompt.as_bytes()).into();
        let tokens = {
            let mut server = self.server.lock().map_err(|e| e.to_string())?;
            if server.run != run || server.phase != "ready" {
                return Err("The server changed while counting tokens.".into());
            }
            if server.temporary {
                Arc::new(OnceCell::new())
            } else {
                match &server.prompt_count {
                    Some(entry) if entry.fingerprint == fingerprint => entry.tokens.clone(),
                    _ => {
                        let tokens = Arc::new(OnceCell::new());
                        server.prompt_count = Some(PromptCount {
                            fingerprint,
                            tokens: tokens.clone(),
                        });
                        tokens
                    }
                }
            }
        };
        let count = tokens
            .get_or_try_init(|| self.tokenize_at(run, url, prompt, true))
            .await?;
        if self.token_server()?.0 != run {
            return Err("The server changed while counting tokens.".into());
        }
        Ok(*count)
    }

    fn token_server(&self) -> Result<(Uuid, String)> {
        let server = self.server.lock().map_err(|e| e.to_string())?;
        if server.phase != "ready" {
            return Err("Tokenization is available when the server is ready.".into());
        }
        Ok((
            server.run,
            server
                .url
                .clone()
                .ok_or("The server address is unavailable.")?,
        ))
    }

    async fn tokenize_at(
        &self,
        run: Uuid,
        url: &str,
        content: &str,
        parse_special: bool,
    ) -> Result<usize> {
        let response: Value = self.client.post(format!("{url}/tokenize"))
            .timeout(Duration::from_secs(3))
            .json(&json!({"content": content, "add_special": false, "parse_special": parse_special, "with_pieces": false}))
            .send().await.and_then(|response| response.error_for_status())
            .map_err(|e| format!("Server tokenization is unavailable: {e}"))?
            .json().await.map_err(|e| format!("Invalid tokenization response: {e}"))?;
        let tokens = response
            .get("tokens")
            .and_then(Value::as_array)
            .ok_or("The server did not return token IDs.")?
            .len();
        let server = self.server.lock().map_err(|e| e.to_string())?;
        if server.run != run || server.phase != "ready" {
            return Err("The server changed while counting tokens.".into());
        }
        Ok(tokens)
    }

    pub async fn tokenize_text(&self, content: &str) -> Result<usize> {
        let (run, url) = self.token_server()?;
        self.tokenize_at(run, &url, content, false).await
    }

    pub(crate) async fn count_chat_prompt(&self, body: &Value) -> Result<usize> {
        let (run, url) = self.token_server()?;
        let prompt = self.render_token_prompt(&url, body).await?;
        self.count_rendered(run, &url, &prompt).await
    }

    async fn render_token_prompt(&self, url: &str, body: &Value) -> Result<String> {
        let rendered: Value = self
            .client
            .post(format!("{url}/apply-template"))
            .timeout(Duration::from_secs(3))
            .json(body)
            .send()
            .await
            .and_then(|response| response.error_for_status())
            .map_err(|error| error.to_string())?
            .json()
            .await
            .map_err(|error| error.to_string())?;
        rendered["prompt"]
            .as_str()
            .map(str::to_owned)
            .ok_or("The template did not return a prompt.".into())
    }

    pub async fn prompt_tokens(&self, messages: Vec<ChatMessage>) -> Result<PromptTokens> {
        let (run, url) = self.token_server()?;
        let prompt = self
            .render_token_prompt(&url, &json!({"messages": messages}))
            .await;
        let templated = prompt.is_ok();
        let prompt = prompt.unwrap_or_else(|_| {
            messages
                .iter()
                .map(|message| message.content.as_str())
                .collect::<Vec<_>>()
                .join("\n\n")
        });
        let tokens = if templated {
            self.count_rendered(run, &url, &prompt).await?
        } else {
            self.tokenize_at(run, &url, &prompt, false).await?
        };
        Ok(PromptTokens { tokens, templated })
    }
}
