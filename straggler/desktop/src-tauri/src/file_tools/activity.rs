use super::{
    folder::validate_path,
    operations::{EDIT_ARGUMENTS, NO_EXACT_MATCH, STALE_ORIGINAL},
    Output, CONTEXT_LIMIT, INVALID_ARGUMENTS, OVERWRITE_NEEDS_READ, STALE_READ,
};
use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Action {
    List,
    Find,
    Search,
    Read,
    Edit,
    Write,
    Create,
    Move,
    Delete,
    Execute,
    Unavailable,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Running,
    Completed,
    Applied,
    Proposed,
    Failed,
    Rejected,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationActivity {
    pub id: usize,
    action: Action,
    status: Status,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    destination: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    change_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lines: Option<[u64; 2]>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    limited: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<&'static str>,
}

pub(super) struct OperationChange {
    pub id: Uuid,
    pub created: bool,
}

impl OperationActivity {
    pub(crate) fn new(id: usize, tool: &str, arguments: Option<&Value>) -> Self {
        let action = match tool {
            "list_files" => Action::List,
            "find_files" => Action::Find,
            "search_files" => Action::Search,
            "read_file" | "read_image" => Action::Read,
            "edit_file" => Action::Edit,
            "write_file" => Action::Write,
            "move_file" => Action::Move,
            "delete_file" => Action::Delete,
            "bash" => Action::Execute,
            _ => Action::Unavailable,
        };
        let path = arguments.and_then(|args| match action {
            Action::List | Action::Find | Action::Search => match args.get("path") {
                None => Some(".".into()),
                Some(path) if path.as_str() == Some(".") => Some(".".into()),
                Some(_) => display_path(args, "path"),
            },
            Action::Move => display_path(args, "from"),
            Action::Execute => None,
            Action::Unavailable => None,
            _ => display_path(args, "path"),
        });
        Self {
            id,
            action,
            status: Status::Running,
            path,
            destination: arguments
                .filter(|_| matches!(action, Action::Move))
                .and_then(|args| display_path(args, "to")),
            change_id: None,
            lines: None,
            limited: false,
            detail: None,
        }
    }

    pub(crate) fn reject(&mut self, message: &'static str) {
        self.status = Status::Rejected;
        self.detail = Some(message);
    }

    pub(crate) fn complete(&mut self, output: &Output) {
        if let Some(change) = &output.change {
            self.change_id = Some(change.id);
            if change.created {
                self.action = Action::Create;
            }
        }
        let value = &output.value;
        self.status = match value["status"].as_str() {
            Some("ok") => Status::Completed,
            Some("applied") => Status::Applied,
            // The final guest diff can replace or revert any intermediate edit.
            Some("pending_review") if value["workspace_changed"] == true => Status::Completed,
            Some("pending_review") => Status::Proposed,
            _ => Status::Failed,
        };
        if let (Some(first), Some(last)) =
            (value["start_line"].as_u64(), value["end_line"].as_u64())
        {
            if first <= last {
                self.lines = Some([first, last]);
            }
        }
        self.limited = value["next_line"].is_u64()
            || value["partial_line"] == true
            || value["truncated"] == true
            || output.page_limited;
        // The operation timeline only displays known safe messages. Dispatch
        // errors can contain private paths or text from a document parser.
        self.detail = value["message"].as_str().and_then(|message| {
            [
                CONTEXT_LIMIT,
                INVALID_ARGUMENTS,
                EDIT_ARGUMENTS,
                NO_EXACT_MATCH,
                OVERWRITE_NEEDS_READ,
                STALE_READ,
                STALE_ORIGINAL,
            ]
            .into_iter()
            .find(|&detail| message == detail)
        });
    }
}

// Display only relative paths allowed by the same lexical checks as the tool.
// The dispatcher still authorizes actual filesystem access.
fn display_path(arguments: &Value, key: &str) -> Option<String> {
    let path = arguments[key].as_str()?;
    validate_path(path).ok().map(|()| path.to_owned())
}

impl std::fmt::Debug for OperationActivity {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("OperationActivity")
            .field("id", &self.id)
            .field("action", &self.action)
            .field("status", &self.status)
            .finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn timeline_shows_safe_failure_details_without_copying_native_errors() {
        for (error, expected) in [
            (STALE_READ, Some(STALE_READ)),
            (INVALID_ARGUMENTS, Some(INVALID_ARGUMENTS)),
            ("Cannot save the file at /private/example/store.json.", None),
        ] {
            let mut operation = OperationActivity::new(0, "write_file", None);
            operation.complete(&Output {
                value: json!({"status":"error","message":error}),
                page_limited: false,
                change: None,
            });
            let serialized = serde_json::to_value(operation).unwrap();
            assert_eq!(serialized["status"], "failed");
            assert_eq!(serialized["detail"].as_str(), expected);
            assert!(!serialized.to_string().contains("/private/"));
        }
    }
}
