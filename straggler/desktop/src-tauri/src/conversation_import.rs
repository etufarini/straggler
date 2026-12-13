use crate::Result;
use serde::Serialize;
use serde_json::Value;
use std::{fs, path::Path};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedConversation {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_files: Option<bool>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub local_file_providers: Vec<String>,
    pub title: Option<String>,
    pub created_at: Option<String>,
    pub model: Option<String>,
    pub system_prompt: Option<String>,
    pub messages: Vec<ImportedMessage>,
}

#[derive(Debug, Serialize)]
pub struct ImportedMessage {
    pub role: String,
    pub content: String,
    pub reasoning: String,
    pub model: Option<String>,
}

fn optional_string(value: &Value, key: &str) -> Result<Option<String>> {
    match value.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => Ok(Some(text.clone())),
        _ => Err(format!("The {key} field must be text.")),
    }
}

pub fn parse(contents: &str) -> Result<ImportedConversation> {
    let root: Value =
        serde_json::from_str(contents).map_err(|e| format!("The file is not valid JSON: {e}"))?;
    parse_value(&root)
}
fn parse_value(root: &Value) -> Result<ImportedConversation> {
    let (conversation, values) = if let Some(messages) = root.as_array() {
        (root, messages)
    } else {
        if root.get("format").and_then(Value::as_str) != Some("mir.cpp/conversation") {
            return Err(
                "Expected a mir.cpp/conversation export or an array of role/content messages."
                    .into(),
            );
        }
        if root.get("version").and_then(Value::as_u64) != Some(1) {
            return Err("This chat version is not supported. Use version 1.".into());
        }
        let conversation = root
            .get("conversation")
            .filter(|value| value.is_object())
            .ok_or("The file must contain exactly one conversation object.")?;
        let messages = conversation
            .get("messages")
            .and_then(Value::as_array)
            .ok_or("The chat must contain an array of messages.")?;
        (conversation, messages)
    };
    let title = optional_string(conversation, "title")?;
    if title.as_ref().is_some_and(|text| text.len() > 1024) {
        return Err("The chat title exceeds 1024 UTF-8 bytes.".into());
    }
    let local_file_providers = match conversation.get("localFileProviders") {
        Some(value) => serde_json::from_value::<Vec<String>>(value.clone())
            .map_err(|_| "The localFileProviders field must be an array of provider IDs.")?,
        None => Vec::new(),
    };
    crate::history::validate_file_providers(&local_file_providers)?;
    let local_files = match conversation.get("localFiles") {
        None => None,
        Some(Value::Bool(value)) => Some(*value),
        _ => return Err("The localFiles field must be true or false.".into()),
    };
    let tags = match conversation.get("tags") {
        Some(value) => serde_json::from_value::<Vec<String>>(value.clone())
            .map_err(|_| "Expected an array of chat tags.")?,
        None => Vec::new(),
    };
    crate::history::validate_tags(&tags)?;
    let mut imported = ImportedConversation {
        tags,
        local_files: if local_file_providers.is_empty() {
            local_files
        } else {
            Some(true)
        },
        local_file_providers,
        title,
        created_at: optional_string(conversation, "createdAt")?,
        model: optional_string(conversation, "model")?,
        system_prompt: None,
        messages: Vec::new(),
    };
    for (index, value) in values.iter().enumerate() {
        let role = value
            .get("role")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("Message {} is missing its role.", index + 1))?;
        if !matches!(role, "system" | "user" | "assistant") {
            return Err(format!(
                "Message {} has an unsupported role: {role}.",
                index + 1
            ));
        }
        let content = value
            .get("content")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("Message {} is missing text content.", index + 1))?;
        if role == "system" {
            let prompt = imported.system_prompt.get_or_insert_with(String::new);
            if !prompt.is_empty() {
                prompt.push_str("\n\n");
            }
            prompt.push_str(content);
            if prompt.len() > 65536 || prompt.contains('\0') {
                return Err("System instructions must use at most 65536 UTF-8 bytes without NUL characters.".into());
            }
        } else {
            let reasoning = if role == "assistant" {
                match optional_string(value, "reasoning_content")? {
                    Some(reasoning) => reasoning,
                    None => optional_string(value, "reasoning")?.unwrap_or_default(),
                }
            } else {
                String::new()
            };
            imported.messages.push(ImportedMessage {
                role: role.into(),
                content: content.into(),
                reasoning,
                model: if role == "assistant" {
                    optional_string(value, "model")?
                } else {
                    None
                },
            });
        }
    }
    Ok(imported)
}

pub fn read(path: &Path) -> Result<ImportedConversation> {
    let contents =
        fs::read_to_string(path).map_err(|e| format!("Cannot read the JSON file as UTF-8: {e}"))?;
    parse(&contents)
}

pub fn read_many(paths: Vec<std::path::PathBuf>) -> Result<Vec<ImportedConversation>> {
    use std::io::Read;
    let mut remaining = 64 * 1024 * 1024;
    let mut chats = Vec::new();
    for path in paths {
        let file = fs::File::open(path).map_err(|e| format!("Cannot open chat JSON: {e}"))?;
        if !file.metadata().map_err(|e| e.to_string())?.is_file() {
            return Err("Choose regular JSON files.".into());
        }
        let mut bytes = Vec::new();
        file.take(remaining + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("Cannot read chat JSON: {e}"))?;
        remaining = remaining
            .checked_sub(bytes.len() as u64)
            .ok_or("Select up to 64 MiB of JSON at once.")?;
        let root: Value =
            serde_json::from_slice(&bytes).map_err(|e| format!("Invalid chat JSON: {e}"))?;
        if root.get("format").and_then(Value::as_str) == Some("straggler/chats") {
            if root["version"] != 1 {
                return Err("Unsupported chat bundle version.".into());
            }
            let entries = root["conversations"]
                .as_array()
                .filter(|v| !v.is_empty())
                .ok_or("Expected a non-empty chat bundle.")?;
            for entry in entries {
                chats.push(parse_value(entry)?);
            }
        } else {
            chats.push(parse_value(&root)?);
        }
    }
    if chats.is_empty() {
        return Err("Select at least one chat.".into());
    }
    Ok(chats)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn reads_multiple_files_and_rejects_malformed_bundles() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("export.json");
        let entry =
            json!({"format":"mir.cpp/conversation","version":1,"conversation":{"messages":[]}});
        let mut bundle =
            json!({"format":"straggler/chats","version":1,"conversations":[entry,entry]});
        fs::write(&path, bundle.to_string()).unwrap();
        assert_eq!(
            read_many(vec![path.clone(), path.clone()]).unwrap().len(),
            4
        );
        bundle["conversations"][1]["conversation"]["tags"] = json!(["Test", "test"]);
        fs::write(&path, bundle.to_string()).unwrap();
        assert!(read_many(vec![path.clone()]).is_err());
        bundle["conversations"][1]["conversation"]["tags"] = json!(["Test"]);
        bundle["conversations"][1]["conversation"]["messages"] = json!([{"role":"invalid"}]);
        fs::write(&path, bundle.to_string()).unwrap();
        assert!(read_many(vec![path]).is_err());
    }

    #[test]
    fn mir_v1_preserves_metadata_system_text_and_assistant_reasoning() {
        let result = parse(&json!({
            "format": "mir.cpp/conversation", "version": 1, "exportedAt": "ignored",
            "conversation": {"title":"Example", "createdAt":"2026-11-11T00:00:00Z", "model":"example.gguf",
                "messages":[{"role":"system","content":"Instructions"}, {"role":"user","content":"Question","extra":true},
                    {"role":"assistant","content":"Answer","reasoning_content":"Thinking","model":"earlier.gguf"}]}
        }).to_string()).unwrap();
        assert_eq!(result.title.as_deref(), Some("Example"));
        assert_eq!(result.created_at.as_deref(), Some("2026-11-11T00:00:00Z"));
        assert_eq!(result.system_prompt.as_deref(), Some("Instructions"));
        assert_eq!(result.messages.len(), 2);
        assert_eq!(result.messages[1].reasoning, "Thinking");
        assert_eq!(result.messages[1].model.as_deref(), Some("earlier.gguf"));
    }

    #[test]
    fn plain_array_accepts_reasoning_alias_and_ignores_unknown_fields() {
        let result = parse(
            r#"[{"role":"assistant","content":"Partial","reasoning":"Alias","statistics":{}}]"#,
        )
        .unwrap();
        assert!(result.title.is_none());
        assert_eq!(result.messages[0].reasoning, "Alias");
        assert!(parse("[]").unwrap().messages.is_empty());
    }

    #[test]
    fn canonical_reasoning_takes_precedence_over_the_alias() {
        let imported = parse(r#"[{"role":"assistant","content":"Answer","reasoning_content":"Canonical","reasoning":42}]"#).unwrap();
        assert_eq!(imported.messages[0].reasoning, "Canonical");
    }

    #[test]
    fn invalid_inputs_are_rejected_without_writing_anything() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source.json");
        for invalid in [
            "not JSON",
            "{}",
            r#"{"format":"other","version":1,"conversation":{}}"#,
            r#"{"format":"mir.cpp/conversation","version":2,"conversation":{"messages":[]}}"#,
            r#"{"format":"mir.cpp/conversation","version":1,"conversation":[{},{}]}"#,
            r#"[{"role":"tool","content":"No"}]"#,
            r#"[{"role":"user"}]"#,
            r#"[{"role":"user","content":null}]"#,
            r#"[{"messages":[]},{"messages":[]}]"#,
        ] {
            fs::write(&source, invalid).unwrap();
            assert!(read(&source).is_err(), "accepted {invalid}");
            assert_eq!(fs::read_to_string(&source).unwrap(), invalid);
            assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
        }
    }
}
