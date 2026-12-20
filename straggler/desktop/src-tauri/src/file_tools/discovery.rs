use crate::Result;
use regex::{Regex, RegexBuilder};
use serde_json::{json, Value};

pub(super) enum Query {
    Literal(String),
    Pattern(Regex),
}

impl Query {
    pub fn new(query: String, regex: bool, ignore_case: bool) -> Result<Self> {
        if query.is_empty() || query.len() > 256 || query.contains(['\n', '\r', '\0']) {
            return Err("Search for 1–256 UTF-8 bytes on one line.".into());
        }
        if !regex && !ignore_case {
            return Ok(Self::Literal(query));
        }
        let pattern = if regex { query } else { regex::escape(&query) };
        // A short expression with nested repetitions can still compile to a large automaton.
        RegexBuilder::new(&pattern)
            .case_insensitive(ignore_case)
            .size_limit(1024 * 1024)
            .dfa_size_limit(1024 * 1024)
            .build()
            .map(Self::Pattern)
            .map_err(|_| {
                "Invalid or overly complex search pattern. Simplify it or use literal search."
                    .into()
            })
    }

    pub fn find(&self, line: &str) -> Option<usize> {
        match self {
            Self::Literal(text) => line.find(text),
            Self::Pattern(pattern) => pattern.find(line).map(|hit| hit.start()),
        }
    }
}

// Offsets count visible results, never raw directory entries or protected paths.
pub(super) struct Page {
    offset: usize,
    skip: usize,
    limit: usize,
    remaining: usize,
    items: Vec<Value>,
    more: bool,
}

impl Page {
    pub fn new(offset: usize, limit: usize, max: usize, budget: usize) -> Result<Self> {
        if !(1..=max).contains(&limit) {
            return Err(format!("Choose a limit between 1 and {max}."));
        }
        Ok(Self {
            offset,
            skip: offset,
            limit,
            remaining: budget.saturating_sub(256),
            items: Vec::new(),
            more: false,
        })
    }

    pub fn skip(&mut self) -> bool {
        if self.skip == 0 {
            return false;
        }
        self.skip -= 1;
        true
    }

    pub fn push(&mut self, item: Value) -> bool {
        let bytes = item.to_string().len() + 1;
        if self.items.len() == self.limit || bytes > self.remaining {
            self.more = true;
            return false;
        }
        self.remaining -= bytes;
        self.items.push(item);
        true
    }

    pub fn finish(self, key: &str, incomplete: bool) -> Value {
        let mut result = json!({"status":"ok","truncated":self.more || incomplete});
        // A scan limit or an item larger than the entire budget cannot be
        // resolved by replaying the same request at the same offset.
        if self.more && !self.items.is_empty() {
            result["next_offset"] = json!(self.offset + self.items.len());
        }
        result[key] = Value::Array(self.items);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_tools::tests::test_turn;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn discovery_reports_requested_folder_errors_and_marks_partial_walks() {
        let root = tempfile::tempdir().unwrap();
        let nested = root.path().join("nested");
        fs::create_dir(&nested).unwrap();
        fs::write(nested.join(".gitignore"), "x".repeat(1025)).unwrap();
        fs::write(nested.join("hidden.txt"), "marker").unwrap();
        let mut turn = test_turn(root.path());
        for (name, mut args) in [
            ("list_files", json!({"depth":2})),
            ("find_files", json!({"pattern":"**/*.txt"})),
            ("search_files", json!({"query":"marker"})),
        ] {
            let partial = turn.dispatch(name, &args.to_string(), 4096).value;
            assert_eq!(partial["status"], "ok");
            assert_eq!(partial["truncated"], true);
            assert!(!partial.to_string().contains("hidden.txt"));
            args["path"] = json!("nested");
            let failure = turn.dispatch(name, &args.to_string(), 4096).value;
            assert_eq!(failure["status"], "error");
            assert!(failure["message"]
                .as_str()
                .unwrap()
                .contains("Ignore rules"));
        }
    }

    #[test]
    fn file_tool_discovery_pages_visible_results_across_directories() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("src")).unwrap();
        for path in ["a.rs", "b.txt", "src/c.rs", "src/d.rs", ".env"] {
            fs::write(root.path().join(path), "pub fn Alpha() {}\nfn beta() {}").unwrap();
        }
        symlink("a.rs", root.path().join("alias.rs")).unwrap();
        let mut turn = test_turn(root.path());
        for (name, mut args, key, count) in [
            ("list_files", json!({"depth":2}), "entries", 5),
            ("find_files", json!({"pattern":"**/*.rs"}), "matches", 3),
            (
                "search_files",
                json!({"query":r"^(pub )?fn (alpha|BETA)\(","ignore_case":true,"regex":true,"glob":"**/*.rs"}),
                "matches",
                6,
            ),
        ] {
            let full = turn.dispatch(name, &args.to_string(), 4096).value;
            assert_eq!(full[key].as_array().unwrap().len(), count);
            assert!(!full.to_string().contains(".env"));
            assert!(!full.to_string().contains("alias.rs"));
            args["limit"] = json!(2);
            let mut rows = Vec::new();
            for _ in 0..count {
                let page = turn.dispatch(name, &args.to_string(), 4096).value;
                rows.extend_from_slice(page[key].as_array().unwrap());
                if page["truncated"] == false {
                    assert!(page.get("next_offset").is_none());
                    break;
                }
                assert_eq!(page["next_offset"], rows.len());
                args["offset"] = page["next_offset"].clone();
            }
            assert_eq!(Value::Array(rows), full[key]);
            args["limit"] = json!(0);
            assert_eq!(
                turn.dispatch(name, &args.to_string(), 4096).value["status"],
                "error"
            );
        }
    }

    #[test]
    fn file_tool_discovery_handles_literal_unicode_limits_and_invalid_filters() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("data.txt"), "É.A\nÉxA\né.a\n".repeat(40)).unwrap();
        let mut turn = test_turn(root.path());
        let mut search = |args: Value, budget| {
            turn.dispatch("search_files", &args.to_string(), budget)
                .value
        };
        let literal = search(json!({"query":"é.a"}), 8192);
        assert_eq!(literal["matches"][0]["line"], 3);
        assert_eq!(literal["next_offset"], 20);
        let folded = search(json!({"query":"é.a","ignore_case":true,"limit":100}), 8192);
        assert_eq!(folded["matches"].as_array().unwrap().len(), 80);
        assert_eq!(folded["truncated"], false);
        let small = search(json!({"query":"é.a"}), 512);
        assert!(small["next_offset"].as_u64().unwrap() < 20);
        assert!(small.to_string().len() <= 512);
        let oversized = search(json!({"query":"é.a","context_lines":10}), 512);
        assert_eq!(oversized["truncated"], true);
        assert!(oversized.get("next_offset").is_none());
        for args in [
            json!({"query":"private[","regex":true}),
            json!({"query":"(a{1000}){1000}","regex":true}),
            json!({"query":"a","glob":"../private/*"}),
            json!({"query":"a","path":".env","regex":true}),
            json!({"query":"a","limit":101}),
            json!({"query":"a","offset":-1}),
            json!({"query":"a","ignore_case":"true"}),
        ] {
            let failure = search(args, 8192);
            assert_eq!(failure["status"], "error");
            assert!(!failure.to_string().contains("private"));
        }
    }
}
