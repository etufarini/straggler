use crate::{Result, Runtime};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashSet, time::Duration};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerDetails {
    pub run_id: Uuid,
    pub context_size: Option<u64>,
    pub tools_supported: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parallel_tools_supported: Option<bool>,
    pub vision_supported: Option<bool>,
    pub reasoning_supported: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_default: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_budget_supported: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_toggle_supported: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_required: Option<bool>,
    pub effort_levels: Vec<String>,
    pub system_role_supported: Option<bool>,
    pub error: Option<String>,
}

impl ServerDetails {
    pub(crate) fn unknown(run_id: Uuid) -> Self {
        Self {
            run_id,
            context_size: None,
            tools_supported: None,
            parallel_tools_supported: None,
            vision_supported: None,
            reasoning_supported: None,
            reasoning_default: None,
            reasoning_budget_supported: None,
            reasoning_toggle_supported: None,
            reasoning_required: None,
            effort_levels: Vec::new(),
            system_role_supported: None,
            error: None,
        }
    }
}

impl Runtime {
    pub async fn server_details(&self) -> Result<ServerDetails> {
        let (run, url) = {
            let server = self.server.lock().map_err(|e| e.to_string())?;
            if server.phase != "ready" || server.child.is_none() {
                return Err("Model capabilities are available after the server is ready.".into());
            }
            (
                server.run,
                server
                    .url
                    .clone()
                    .ok_or("The server address is unavailable.")?,
            )
        };
        if let Some(cached) = self
            .model_details
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
        {
            if cached.run_id == run && cached.error.is_none() && cached.context_size.is_some() {
                return Ok(cached.clone());
            }
        }
        let mut details = ServerDetails::unknown(run);
        if let Err(error) = self.read_model_details(&url, &mut details).await {
            details.error = Some(error);
        }
        let server = self.server.lock().map_err(|e| e.to_string())?;
        if server.run != run || server.phase != "ready" {
            return Err("The server changed while reading model capabilities.".into());
        }
        *self.model_details.lock().map_err(|e| e.to_string())? = Some(details.clone());
        Ok(details)
    }

    async fn read_model_details(&self, url: &str, details: &mut ServerDetails) -> Result<()> {
        let props: Value = self
            .client
            .get(format!("{url}/props"))
            .timeout(Duration::from_secs(3))
            .send()
            .await
            .and_then(|response| response.error_for_status())
            .map_err(|e| format!("Model properties are unavailable: {e}"))?
            .json()
            .await
            .map_err(|e| format!("Invalid model properties: {e}"))?;
        details.vision_supported = props["modalities"]["vision"].as_bool();
        // llama-server reports slot_n_ctx here, independently of total_slots.
        details.context_size = props["default_generation_settings"]["n_ctx"]
            .as_u64()
            .filter(|&n| n > 0);
        let capabilities = &props["chat_template_caps"];
        let (jinja, budget) = {
            let server = self.server.lock().map_err(|e| e.to_string())?;
            (server.jinja, server.reasoning_budget)
        };
        details.tools_supported = capabilities["supports_tool_calls"]
            .as_bool()
            .map(|supported| {
                supported && capabilities["supports_tools"].as_bool() == Some(true) && jinja
            });
        details.system_role_supported = capabilities["supports_system_role"].as_bool();
        details.parallel_tools_supported = capabilities["supports_parallel_tool_calls"].as_bool();
        details.effort_levels = advertised_efforts(&capabilities["reasoning_effort_levels"]);
        // Compare the effective launch default to the two explicit request modes.
        // Equal renders cannot distinguish a template that has no thinking mode
        // from one that always reasons. The probe never generates tokens.
        let (default, on, off) = tokio::join!(
            self.render_reasoning_probe(url, "auto"),
            self.render_reasoning_probe(url, "on"),
            self.render_reasoning_probe(url, "off")
        );
        details.reasoning_toggle_supported = Some(false);
        if let (Some(on), Some(off)) = (on, off) {
            if on != off {
                details.reasoning_supported = Some(true);
                details.reasoning_toggle_supported = Some(true);
                if let Some(default) = default {
                    // A distinct default may encode a different effort or mode.
                    details.reasoning_default = if default == on {
                        Some(true)
                    } else if default == off {
                        Some(false)
                    } else {
                        None
                    };
                }
            }
        }
        if !details.effort_levels.is_empty() {
            details.reasoning_supported = Some(true);
        }
        details.reasoning_budget_supported =
            Some(budget && details.reasoning_supported == Some(true));
        Ok(())
    }

    async fn render_reasoning_probe(&self, url: &str, reasoning: &str) -> Option<String> {
        let mut body = json!({
            "messages": [{"role": "user", "content": "Capability check."}],
        });
        apply_local_reasoning(&mut body, reasoning, "auto");
        let response: Value = self
            .client
            .post(format!("{url}/apply-template"))
            .timeout(Duration::from_secs(3))
            .json(&body)
            .send()
            .await
            .and_then(|response| response.error_for_status())
            .ok()?
            .json()
            .await
            .ok()?;
        response["prompt"]
            .as_str()
            .filter(|prompt| !prompt.is_empty())
            .map(str::to_owned)
    }
}

pub(crate) fn apply_local_reasoning(body: &mut Value, reasoning: &str, effort: &str) {
    if reasoning == "auto" && effort == "auto" {
        return;
    }
    let enabled = reasoning != "off";
    body["chat_template_kwargs"] = json!({"enable_thinking": enabled});
    if !enabled {
        body["reasoning_effort"] = json!("none");
    } else if effort != "auto" {
        body["reasoning_effort"] = json!(effort);
    }
}

pub(crate) fn advertised_efforts(levels: &Value) -> Vec<String> {
    let mut seen = HashSet::new();
    levels
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|value| {
            valid_effort(value) && !matches!(*value, "none" | "off" | "auto" | "default")
        })
        .filter(|&value| seen.insert(value))
        .map(str::to_owned)
        .collect()
}

pub fn valid_effort(value: &str) -> bool {
    value.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && value.len() <= 32
        && value.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'_' | b'-')
        })
}
