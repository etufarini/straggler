use super::{CloudModel, ProviderKind};
use crate::{
    model::{advertised_efforts, ServerDetails},
    Result,
};
use serde_json::Value;
use uuid::Uuid;

pub fn unknown_details() -> ServerDetails {
    ServerDetails::unknown(Uuid::nil())
}

pub(super) fn fill_documented_details(kind: ProviderKind, id: &str, details: &mut ServerDetails) {
    match kind {
        ProviderKind::DeepSeek => fill_documented_deepseek_details(id, details),
        ProviderKind::Mistral => fill_documented_mistral_reasoning(id, details),
        _ => {}
    }
}

fn fill_documented_deepseek_details(id: &str, details: &mut ServerDetails) {
    // /models can omit context_window. The official Chat Completions catalog
    // documents tool calling and a 1M-token window for these models and aliases:
    // https://api-docs.deepseek.com/quick_start/pricing/
    if matches!(
        id,
        "deepseek-flash" | "deepseek-v4-pro" | "deepseek-v4-flash" | "deepseek-v4-flash-vision-exp"
    ) {
        details.context_size.get_or_insert(1_048_576);
        details.tools_supported.get_or_insert(true);
    }
    // The direct Chat Completions API defaults to thinking and accepts an off switch.
    // https://api-docs.deepseek.com/guides/thinking_mode/
    if matches!(
        id,
        "deepseek-flash" | "deepseek-v4-pro" | "deepseek-v4-flash"
    ) {
        details.reasoning_supported = Some(true);
        details.reasoning_default = Some(true);
        details.reasoning_toggle_supported = Some(true);
        if details.effort_levels.is_empty() {
            details.effort_levels = ["low", "high", "max"].map(str::to_owned).to_vec();
        }
    }
}

fn fill_documented_mistral_reasoning(id: &str, details: &mut ServerDetails) {
    // These direct API model IDs document their mode and accepted efforts separately
    // from the generic API enum. Other catalog entries use declared capabilities.
    // https://docs.mistral.ai/inference/conversations/reasoning
    match id {
        "mistral-large-4" | "mistral-large-4-0" => {
            details.reasoning_supported = Some(true);
            details.reasoning_default = Some(true);
            details.reasoning_required = Some(true);
            details.reasoning_toggle_supported = Some(false);
            details.effort_levels = ["low", "medium", "high"].map(str::to_owned).to_vec();
        }
        "mistral-medium-3-5" | "mistral-small-2603" => {
            details.reasoning_supported = Some(true);
            if id == "mistral-medium-3-5" {
                details.reasoning_default = Some(false);
            }
            details.reasoning_toggle_supported = Some(true);
            details.effort_levels = vec!["high".into()];
        }
        // Legacy catalog entries kept the off mode in the effort list.
        _ if details.effort_levels.iter().any(|level| level == "none")
            && details.effort_levels.iter().any(|level| level != "none") =>
        {
            details.reasoning_toggle_supported.get_or_insert(true);
        }
        _ => {}
    }
}

fn openrouter_reasoning(entry: &Value, details: &mut ServerDetails) {
    let reasoning = &entry["reasoning"];
    // Older catalogs advertise the parameter and use the gateway defaults.
    // https://openrouter.ai/docs/guides/best-practices/reasoning-tokens#discovering-per-model-reasoning-options
    if !reasoning.is_object() {
        if details.reasoning_supported == Some(true) {
            details.effort_levels = ["low", "medium", "high"].map(str::to_owned).to_vec();
        }
        return;
    }
    details.reasoning_supported = Some(true);
    details.reasoning_required = reasoning["mandatory"].as_bool();
    details.reasoning_toggle_supported = details.reasoning_required.map(|required| !required);
    details.reasoning_default = if details.reasoning_required == Some(true) {
        Some(true)
    } else {
        reasoning["default_enabled"]
            .as_bool()
            .or_else(|| (reasoning["default_effort"] == "none").then_some(false))
    };
    details.effort_levels = match reasoning.get("supported_efforts") {
        Some(Value::Null) => ["max", "xhigh", "high", "medium", "low", "minimal"]
            .map(str::to_owned)
            .to_vec(),
        Some(levels) => advertised_efforts(levels),
        None => Vec::new(),
    };
}

pub fn parse(kind: ProviderKind, body: Value) -> Result<Vec<CloudModel>> {
    let entries = body
        .get("data")
        .and_then(Value::as_array)
        .ok_or("The cloud service did not return a model list.")?;
    let mut models = Vec::new();
    let mut ids = std::collections::HashSet::new();
    for entry in entries {
        let Some(id) = entry
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty() && id.len() <= 1024 && !id.contains('\0'))
        else {
            continue;
        };
        if !ids.insert(id) {
            continue;
        }
        let mut details = unknown_details();
        match kind {
            ProviderKind::OpenRouter => {
                details.context_size = entry["context_length"].as_u64().filter(|n| *n > 0);
                details.vision_supported = entry
                    .pointer("/architecture/input_modalities")
                    .and_then(Value::as_array)
                    .map(|values| values.iter().any(|value| value == "image"));
                if let Some(parameters) = entry["supported_parameters"].as_array() {
                    details.tools_supported = Some(parameters.iter().any(|p| p == "tools"));
                    details.parallel_tools_supported =
                        Some(parameters.iter().any(|p| p == "parallel_tool_calls"));
                    details.reasoning_supported = Some(parameters.iter().any(|p| p == "reasoning"));
                }
                openrouter_reasoning(entry, &mut details);
            }
            ProviderKind::Mistral => {
                details.context_size = entry["max_context_length"].as_u64().filter(|n| *n > 0);
                details.vision_supported = entry
                    .pointer("/capabilities/vision")
                    .and_then(Value::as_bool);
                details.tools_supported = entry
                    .pointer("/capabilities/function_calling")
                    .and_then(Value::as_bool);
                details.parallel_tools_supported = entry
                    .pointer("/capabilities/parallel_tool_calls")
                    .and_then(Value::as_bool);
                let declared = entry["supported_parameters"]
                    .as_array()
                    .map(|parameters| parameters.iter().any(|p| p == "reasoning_effort"));
                let levels = &entry["reasoning_effort_levels"];
                details.effort_levels = advertised_efforts(levels);
                details.reasoning_supported = if !details.effort_levels.is_empty() {
                    Some(true)
                } else {
                    declared
                };
                if levels
                    .as_array()
                    .is_some_and(|levels| levels.iter().any(|level| level == "none"))
                {
                    let can_toggle = !details.effort_levels.is_empty();
                    details.reasoning_toggle_supported = Some(can_toggle);
                    if !can_toggle && declared == Some(true) {
                        // Preserve the advertised Off value for existing chats without
                        // offering a toggle that has no advertised On mode.
                        details.effort_levels.push("none".into());
                    }
                }
            }
            ProviderKind::DeepSeek => {
                details.context_size = entry["context_window"].as_u64().filter(|n| *n > 0);
                details.effort_levels = advertised_efforts(&entry["effort"]["supported_levels"]);
                if !details.effort_levels.is_empty() {
                    details.reasoning_supported = Some(true);
                }
            }
            ProviderKind::Custom => {}
        }
        fill_documented_details(kind, id, &mut details);
        models.push(CloudModel {
            id: id.into(),
            name: entry["name"]
                .as_str()
                .filter(|name| !name.is_empty() && name.len() <= 4096 && !name.contains('\0'))
                .unwrap_or(id)
                .into(),
            details,
            supported_parameters: entry["supported_parameters"].as_array().map(|values| {
                values
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            }),
        });
    }
    Ok(models)
}
