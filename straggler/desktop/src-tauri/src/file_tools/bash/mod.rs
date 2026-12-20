mod vm;
mod workspace;
pub(crate) use vm::available;

use super::*;
use std::collections::BTreeMap;

pub(crate) type Confirm = Arc<dyn Fn(&str) -> std::sync::mpsc::Receiver<bool> + Send + Sync>;

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Bash {
    pub automatic: bool,
    pub writable: bool,
}

#[derive(Default)]
pub(super) struct Session {
    machine: Option<vm::Machine>,
    stopped: bool,
    workspace: workspace::Workspace,
    pub confirm: Option<Confirm>,
}

impl Session {
    fn begin_exchange(&mut self, proposals: &mut Vec<Pending>, activity: &mut Activity) {
        // Never publish the old diff if the guest disconnects mid-operation.
        self.stopped = true;
        proposals.clear();
        activity.workspace_status =
            Some("The workspace update could not be confirmed. No changes are available to apply.");
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Command {
    command: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    code: i32,
    output: String,
    elapsed_ms: u64,
    log: String,
    truncated: bool,
    #[serde(default)]
    changes: Option<BTreeMap<String, Option<String>>>,
    #[serde(default)]
    review_error: bool,
}

impl Turn {
    fn bash_snapshot(&mut self, writable: bool) -> Result<Value> {
        let mut files = BTreeMap::new();
        let mut walk = Walk::for_snapshot();
        let mut directories = vec![root_path()];
        let mut total = 0;
        while let Some(dir) = directories.pop() {
            for entry in self.discovery_entries(&dir, &mut walk)? {
                if self.cancel.is_cancelled() {
                    return Err("Bash was cancelled.".into());
                }
                let path = join_relative(&dir, &entry.name);
                if entry.kind == Kind::Directory {
                    directories.push(path);
                } else if entry.bytes <= profile::MAX_FILE_BYTES as u64
                    && documents::require_text_path(&path).is_ok()
                {
                    let Ok(file) = self.folder.read(&path) else {
                        continue;
                    };
                    total += file.text.len();
                    if total > 16 * 1024 * 1024 {
                        return Err(
                            "Link a smaller folder. Bash accepts up to 16 MiB of text.".into()
                        );
                    }
                    self.read_versions
                        .insert(path.clone(), (file.version, file.parent_identity));
                    files.insert(path, file.text);
                }
            }
        }
        if walk.truncated {
            return Err("Link a smaller or shallower folder for Bash.".into());
        }
        let request = json!({"files":files,"writable":writable});
        self.bash.workspace.install(files);
        Ok(request)
    }

    fn bash_review(&mut self, changes: &BTreeMap<String, Option<String>>) -> Result<Vec<Pending>> {
        let mut pending = Vec::new();
        let mut paths = HashSet::new();
        if changes.len() > profile::MAX_WRITE_OPERATIONS
            || changes.values().flatten().map(String::len).sum::<usize>()
                > 2 * profile::MAX_FILE_BYTES
        {
            return Err("Too many Bash changes.".into());
        }
        for (path, text) in changes {
            folder::validate_path(path)?;
            documents::require_text_path(path)?;
            if self.ignore.excludes(&self.folder, path, Kind::File)?
                || !paths.insert(path.to_lowercase())
            {
                return Err("An excluded or duplicate path cannot be reviewed.".into());
            }
            let parent = self.folder.plan_parent(path)?;
            let original = self.folder.snapshot(path)?;
            match (self.read_versions.get(path), original.as_ref()) {
                (Some((version, identity)), Some(file))
                    if *version == file.version && *identity == parent.identity() => {}
                (None, None) => {}
                _ => return Err(STALE_READ.into()),
            }
            let policy = self.access.policy();
            let proposal = match text {
                Some(text) if policy.edit != ActionPolicy::Off => {
                    folder::validate_content(text)?;
                    let before = original
                        .as_ref()
                        .and_then(|s| s.text.as_deref())
                        .unwrap_or_default();
                    let hunks = operations::preview_hunks(before, text)?;
                    let operation = Operation::Write {
                        path: path.clone(),
                        text: text.clone(),
                        version: original.map(|s| s.version),
                    };
                    Pending::new(&self.folder, operation, parent, hunks)?
                }
                None if policy.delete != ActionPolicy::Off => {
                    let version = original.ok_or(STALE_READ)?.version;
                    Pending::new(
                        &self.folder,
                        Operation::Delete {
                            path: path.clone(),
                            version,
                        },
                        parent,
                        Vec::new(),
                    )?
                }
                _ => return Err("File action disabled. Undo this workspace change.".into()),
            };
            pending.push(proposal);
        }
        Ok(pending)
    }

    pub(super) fn run_bash(&mut self, args: Command, budget: usize) -> Result<Value> {
        let policy = self.access.bash.ok_or("Run Bash is off.")?;
        let command = args.command;
        if command.trim().is_empty() || command.len() > 8192 || command.contains('\0') {
            return Err("Supply a nonempty Bash command up to 8192 bytes without NUL.".into());
        }
        if self.bash.stopped {
            return Err("This Bash session has ended.".into());
        }
        if !policy.automatic {
            let confirm = self
                .bash
                .confirm
                .as_ref()
                .ok_or("Bash approval is unavailable.")?;
            let decision = confirm(&command);
            while !self.cancel.is_cancelled() {
                match decision.recv_timeout(std::time::Duration::from_millis(100)) {
                    Ok(true) => break,
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                    _ => {
                        self.bash.stopped = true;
                        return Err("The user declined Bash. Do not retry.".into());
                    }
                }
            }
        }
        if self.cancel.is_cancelled() {
            return Err("Bash was cancelled.".into());
        }
        self.ensure_workspace()?;
        self.bash
            .begin_exchange(&mut self.proposals, &mut self.activity);
        let vm = self.bash.machine.as_mut().ok_or(UNAVAILABLE_TOOL)?;
        let reply: Reply =
            serde_json::from_value(vm.exchange(Some(json!({"command":command})), &self.cancel)?)
                .map_err(|_| "Invalid Bash guest reply.")?;

        self.bash.stopped = false;
        let mut output = reply.output.as_str();
        let limit = (budget.saturating_sub(384) / 2).min(8192);
        while serde_json::to_string(output).unwrap().len() > limit && !output.is_empty() {
            output = &output[output.ceil_char_boundary((output.len() / 4).max(1))..];
        }
        let truncated = reply.truncated || output.len() != reply.output.len();
        self.activity.executions.push(Execution {
            id: Uuid::new_v4(),
            program: command,
            output: output.to_owned(),
            elapsed_ms: reply.elapsed_ms,
            code: reply.code,
        });
        if policy.writable {
            self.refresh_workspace(reply.changes, reply.review_error)?;
        } else {
            self.activity.workspace_status = None;
        }
        let mut value = json!({
            "status": if reply.code == 0 { "ok" } else { "error" },
            "exit_code": reply.code,
            "workspace_changed":self.bash.workspace.changed,
            "output": output,
            "truncated": truncated,
            "pending_review": self.proposals.len(),
        });
        if reply.code != 0 {
            value["recovery"] = json!(if reply.code == 124 {
                "The command timed out or exited with 124. Narrow the task and inspect partial changes."
            } else {
                "Inspect the exit status and output before changing the command or correcting the file."
            });
        }
        if truncated && reply.log.len() < 32 {
            value["log"] = json!(reply.log);
        }
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_tools::tests::test_turn;

    #[test]
    fn bash_snapshot_and_review_recheck_untrusted_paths_and_versions() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("folder");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("a"), "before").unwrap();
        fs::write(root.join(".env"), "synthetic secret").unwrap();
        fs::write(root.join(".gitignore"), "ignored").unwrap();
        fs::write(root.join("ignored"), "synthetic secret").unwrap();
        fs::create_dir(root.join("nested")).unwrap();
        fs::write(root.join("nested/.gitignore"), "*.tmp\n!public.tmp\n").unwrap();
        fs::write(root.join("nested/private.tmp"), "synthetic secret").unwrap();
        fs::write(root.join("nested/public.tmp"), "public").unwrap();
        std::os::unix::fs::symlink(".env", root.join("link")).unwrap();
        let mut turn = test_turn(&root);
        let snapshot = turn.bash_snapshot(true).unwrap();
        assert_eq!(snapshot["files"]["a"], "before");
        assert_eq!(snapshot["files"]["nested/public.tmp"], "public");
        assert!(!snapshot.to_string().contains("synthetic secret"));
        let change = |path: &str| BTreeMap::from([(path.to_owned(), Some("after".into()))]);
        for path in [
            "../escape",
            "/absolute",
            "link",
            ".env",
            "ignored",
            "nested/private.tmp",
            "nested/new.tmp",
            ".git/config",
            "id_ed25519",
            "a\0",
        ] {
            assert!(turn.bash_review(&change(path)).is_err(), "{path}");
        }
        assert!(turn
            .bash_review(&BTreeMap::from([("a".into(), None)]))
            .is_err());
        assert_eq!(turn.bash_review(&change("a")).unwrap().len(), 1);
        assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "before");
        fs::write(root.join("a"), "external").unwrap();
        assert!(turn.bash_review(&change("a")).is_err());
        turn.cancel.cancel();
        assert!(turn.bash_snapshot(true).is_err());
    }

    #[test]
    fn guest_schemas_match_dispatch_permissions() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("folder");
        fs::create_dir(&root).unwrap();
        let mut turn = test_turn(&root);
        let all = EditPolicy {
            edit: ActionPolicy::Automatic,
            r#move: ActionPolicy::Ask,
            delete: ActionPolicy::Ask,
        };
        for (writable, edit, allowed) in [
            (false, all, vec![]),
            (true, EditPolicy::ASK_EDIT, vec!["write_file", "edit_file"]),
            (
                true,
                all,
                vec!["write_file", "edit_file", "move_file", "delete_file"],
            ),
        ] {
            turn.access.edit = Some(edit);
            turn.access.bash = Some(Bash {
                automatic: true,
                writable,
            });
            let tools = schemas(turn.access, true);
            for name in [
                "bash",
                "read_file",
                "find_files",
                "search_files",
                "list_files",
                "write_file",
                "edit_file",
                "move_file",
                "delete_file",
                "read_image",
                "unknown_tool",
            ] {
                let enabled = matches!(
                    name,
                    "bash" | "read_file" | "find_files" | "search_files" | "list_files"
                ) || allowed.contains(&name);
                assert_eq!(
                    tools
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|t| t["function"]["name"] == name),
                    enabled,
                    "{name}"
                );
                assert_eq!(turn.tool_policy(name).is_ok(), enabled, "{name}");
            }
        }
    }

    #[test]
    #[ignore = "Requires the prepared Linux guest and hardware virtualization"]
    fn bash_real_guest_file_first_moves_reverts_and_rejects_stale_views() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("folder");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("a"), "before").unwrap();
        let mut turn = test_turn(&root);
        turn.access.edit = Some(EditPolicy {
            edit: ActionPolicy::Automatic,
            r#move: ActionPolicy::Ask,
            delete: ActionPolicy::Ask,
        });
        turn.access.bash = Some(Bash {
            automatic: true,
            writable: true,
        });
        let run = |turn: &mut Turn, name: &str, args: Value| {
            turn.dispatch(name, &args.to_string(), 8192).value
        };
        assert_eq!(
            run(&mut turn, "read_file", json!({"path":"a"}))["text"],
            "before"
        );
        assert_eq!(
            run(&mut turn, "write_file", json!({"path":"a","text":"after"}))["status"],
            "pending_review"
        );
        assert_eq!(
            run(&mut turn, "bash", json!({"command":"cat a"}))["output"],
            "after"
        );
        assert_eq!(
            run(
                &mut turn,
                "write_file",
                json!({"path":"nested/new","text":"$USER"})
            )["status"],
            "pending_review"
        );
        assert_eq!(
            run(
                &mut turn,
                "move_file",
                json!({"from":"nested/new","to":"a"})
            )["status"],
            "error"
        );
        assert_eq!(
            run(
                &mut turn,
                "move_file",
                json!({"from":"nested/new","to":"b"})
            )["status"],
            "pending_review"
        );
        assert_eq!(
            run(&mut turn, "bash", json!({"command":"cat b"}))["output"],
            "$USER"
        );
        assert_eq!(
            run(&mut turn, "delete_file", json!({"path":"b"}))["status"],
            "ok"
        );
        assert_eq!(turn.proposals.len(), 1);
        assert_eq!(
            run(
                &mut turn,
                "bash",
                json!({"command":"rm a; ln -s /etc/passwd a"})
            )["status"],
            "error"
        );
        assert!(turn.proposals.is_empty());
        assert_eq!(
            run(&mut turn, "read_file", json!({"path":"a"}))["status"],
            "error"
        );
        assert_eq!(
            run(
                &mut turn,
                "bash",
                json!({"command":"rm a; printf before > a"})
            )["status"],
            "ok"
        );
        assert!(turn.proposals.is_empty());
        fs::write(root.join("a"), "external").unwrap();
        assert_eq!(
            run(&mut turn, "read_file", json!({"path":"a"}))["text"],
            "before"
        );
        assert_eq!(
            run(
                &mut turn,
                "edit_file",
                json!({"path":"a","old_text":"before","new_text":"stale"})
            )["status"],
            "error"
        );
        assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "external");
        assert!(!root.join("nested").exists());
    }

    #[test]
    fn bash_permissions_cannot_be_broadened_or_bypass_approval() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("folder");
        fs::create_dir(&root).unwrap();
        let mut turn = test_turn(&root);
        turn.access.bash = Some(Bash {
            automatic: true,
            writable: true,
        });
        assert!(turn.access.restrict(FileSettings::default()).bash.is_none());
        turn.access = turn.access.restrict(FileSettings {
            read: true,
            edit: None,
            bash: Some(Bash::default()),
        });
        let policy = turn.access.bash.unwrap();
        assert!(!policy.automatic && !policy.writable);
        turn.set_confirmation(Some(Arc::new(|command| {
            assert_eq!(command, "echo ok");
            let (send, recv) = std::sync::mpsc::channel();
            send.send(false).unwrap();
            recv
        })));
        for command in ["", "\0", "   "] {
            assert!(turn
                .run_bash(
                    Command {
                        command: command.into()
                    },
                    8192
                )
                .is_err());
        }
        let denied = turn.dispatch("bash", r#"{"command":"echo ok"}"#, 8192);
        assert!(denied.value["message"]
            .as_str()
            .unwrap()
            .contains("declined"));
        assert!(turn.bash.machine.is_none());
        assert!(turn.tool_policy("write_file").is_err());
    }
}
