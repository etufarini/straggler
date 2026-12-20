use serde_json::Value;
use std::collections::VecDeque;
use std::hash::{DefaultHasher, Hash, Hasher};

pub(super) const STALLED: &str =
    "File tools stopped after repeated calls returned the same results. Partial work was kept.";
const CHANGE_STRATEGY: &str =
    "These calls produced the same results twice. Change the approach or summarize what remains unresolved. Repeating the cycle will stop tool use.";
const MAX_PERIOD: usize = 3;

#[derive(Default)]
pub(super) struct Progress {
    recent: VecDeque<(u64, u64)>,
    blocked: Option<u64>,
    pub stopped: bool,
}

// Only compare actions within this turn. Do not retain copies of arguments,
// file contents or tool output, or depend on provider-generated call IDs.
fn fingerprint(value: impl Hash) -> u64 {
    let mut hasher = DefaultHasher::new();
    value.hash(&mut hasher);
    hasher.finish()
}

impl Progress {
    pub fn begin(&mut self, name: &str, arguments: &str) -> u64 {
        let input = match serde_json::from_str::<Value>(arguments) {
            Ok(value) => fingerprint((name, value)),
            Err(_) => fingerprint((name, arguments)),
        };
        self.stopped |= self.blocked.take() == Some(input);
        input
    }

    pub fn observe(&mut self, input: u64, result: &mut Value) {
        if self.stopped {
            return;
        }
        if result["workspace_changed"] == true
            || matches!(
                result["status"].as_str(),
                Some("applied" | "pending_review")
            )
        {
            self.recent.clear();
            return;
        }
        // Each truncated Bash result has a new log path even if its output
        // and exit status have not changed.
        let outcome = if result.get("exit_code").is_some() {
            fingerprint((
                &result["exit_code"],
                &result["output"],
                &result["truncated"],
                &result["pending_review"],
            ))
        } else {
            fingerprint(&*result)
        };
        self.recent.push_back((input, outcome));
        if self.recent.len() > 2 * MAX_PERIOD {
            self.recent.pop_front();
        }
        let recent = self.recent.make_contiguous();
        for period in 1..=recent.len() / 2 {
            let start = recent.len() - period * 2;
            let (first, second) = recent[start..].split_at(period);
            if first == second {
                self.blocked = Some(first[0].0);
                result["recovery"] = Value::from(CHANGE_STRATEGY);
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn considers_results_and_resets_after_progress() {
        let mut guard = Progress::default();
        for output in ["one", "two", "three"] {
            let key = guard.begin("bash", r#"{"command":"check"}"#);
            let mut value = json!({"exit_code":1,"output":output});
            guard.observe(key, &mut value);
            assert!(value.get("recovery").is_none());
        }
        let key = guard.begin("bash", r#"{"command":"check"}"#);
        let mut value = json!({"exit_code":1,"output":"three","log":"/logs/4"});
        guard.observe(key, &mut value);
        assert!(value.get("recovery").is_some());
        let edit = guard.begin("edit_file", "{}");
        guard.observe(edit, &mut json!({"status":"pending_review"}));
        guard.begin("bash", r#"{"command":"check"}"#);
        assert!(!guard.stopped);
    }

    #[test]
    fn detects_alternating_cycles_and_normalizes_arguments() {
        let mut guard = Progress::default();
        for name in ["find_files", "search_files", "find_files", "search_files"] {
            let key = guard.begin(name, r#"{"path":"."}"#);
            guard.observe(key, &mut json!({"status":"ok","matches":[]}));
        }
        guard.begin("find_files", r#"{ "path" : "." }"#);
        assert!(guard.stopped);
    }
}
