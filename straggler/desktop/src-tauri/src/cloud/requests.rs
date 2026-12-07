use super::{CloudDestination, ProviderKind};
use crate::Result;
use serde_json::{json, Value};

// Keep OpenRouter's original reasoning blocks in this request only. Signed text
// and opaque data are needed when replaying an assistant's tool calls.
#[derive(Default)]
pub(crate) struct OpenRouterReasoning {
    blocks: Vec<Value>,
    bytes: usize,
}

impl OpenRouterReasoning {
    pub(crate) fn push(&mut self, event: &Value, event_bytes: usize) -> Result<()> {
        let Some(blocks) = event["choices"][0]["delta"]["reasoning_details"].as_array() else {
            return Ok(());
        };
        if blocks.is_empty() {
            return Ok(());
        }
        self.bytes = self.bytes.saturating_add(event_bytes);
        if self.bytes > 2 * 1024 * 1024 {
            return Err(
                "The cloud tool reasoning is too large to replay. Partial text was kept.".into(),
            );
        }
        for block in blocks {
            let field = match block["type"].as_str() {
                Some("reasoning.text") => "text",
                Some("reasoning.summary") => "summary",
                Some("reasoning.encrypted") => {
                    self.blocks.push(block.clone());
                    continue;
                }
                _ => continue,
            };
            if let Some(previous) = self.blocks.last_mut().filter(|previous| {
                previous["type"] == block["type"]
                    && previous["index"] == block["index"]
                    && (previous["id"].is_null()
                        || block["id"].is_null()
                        || previous["id"] == block["id"])
                    && (previous["format"].is_null()
                        || block["format"].is_null()
                        || previous["format"] == block["format"])
            }) {
                if let Some(part) = block[field].as_str() {
                    if let Value::String(text) = &mut previous[field] {
                        text.push_str(part);
                    } else {
                        previous[field] = Value::String(part.into());
                    }
                }
                for field in ["id", "format", "signature"] {
                    if !block[field].is_null() {
                        previous[field] = block[field].clone();
                    }
                }
            } else {
                self.blocks.push(block.clone());
            }
        }
        Ok(())
    }

    pub(crate) fn append_to(&self, message: &mut Value) {
        if !self.blocks.is_empty() {
            message["reasoning_details"] = Value::Array(self.blocks.clone());
        }
    }
}

pub(crate) fn reasoning(
    body: &mut Value,
    destination: &CloudDestination,
    on: &str,
    effort: &str,
) -> Result<()> {
    let details = &destination.active.model.details;
    // Chat defaults from a previous local model must not become undeclared cloud controls.
    if details.reasoning_supported != Some(true) {
        return Ok(());
    }
    // Older Mistral chats could store `none` as an effort. Keep it equivalent
    // to Off, including when a chat is opened on a model with mandatory thinking.
    let mistral_none = destination.active.kind == ProviderKind::Mistral && effort == "none";
    let off = on == "off" || mistral_none;
    if off && details.reasoning_required == Some(true) {
        return Ok(());
    }
    if effort != "auto" && !off && !details.effort_levels.iter().any(|value| value == effort) {
        return Err("The cloud model does not advertise this reasoning effort. Choose Default or an available level.".into());
    }
    match destination.active.kind {
        ProviderKind::DeepSeek => {
            if on != "auto" || effort != "auto" {
                body["thinking"] = json!({ "type": if off { "disabled" } else { "enabled" } });
            }
            if !off && effort != "auto" {
                body["reasoning_effort"] = json!(effort);
            }
        }
        ProviderKind::OpenRouter => {
            if off {
                body["reasoning"] = json!({"enabled": false});
            } else if on != "auto" || effort != "auto" {
                body["reasoning"] = json!({"enabled": true});
                if effort != "auto" {
                    body["reasoning"]["effort"] = json!(effort);
                }
            }
        }
        ProviderKind::Mistral => {
            if off {
                if details.reasoning_toggle_supported == Some(true)
                    || details.effort_levels.iter().any(|level| level == "none")
                {
                    body["reasoning_effort"] = json!("none");
                } else {
                    return Err("This cloud model does not advertise a way to turn reasoning off. Choose Default or an advertised effort.".into());
                }
            } else if effort != "auto" {
                body["reasoning_effort"] = json!(effort);
            } else if on == "on" && details.reasoning_toggle_supported == Some(true) {
                if let Some(level) = details.effort_levels.iter().find(|level| *level != "none") {
                    body["reasoning_effort"] = json!(level);
                }
            }
        }
        ProviderKind::Custom => {}
    }
    Ok(())
}

pub(crate) fn wire_body(body: &Value, destination: &CloudDestination) -> Value {
    let mut body = body.clone();
    if let Some(object) = body.as_object_mut() {
        for field in [
            "chat_template_kwargs",
            "id_slot",
            "cache_prompt",
            "timings_per_token",
        ] {
            object.remove(field);
        }
    }
    let carry_reasoning = destination.active.kind == ProviderKind::DeepSeek
        && (body.get("tools").is_some()
            || body["messages"].as_array().is_some_and(|messages| {
                messages
                    .iter()
                    .any(|message| message.get("tool_calls").is_some())
            }));
    if let Some(messages) = body["messages"].as_array_mut() {
        for message in messages {
            if let Some(object) = message.as_object_mut() {
                if carry_reasoning && object.get("role").is_some_and(|role| role == "assistant") {
                    object.entry("reasoning_content").or_insert(json!(""));
                } else {
                    object.remove("reasoning_content");
                }
            }
        }
    }
    body
}
