mod vm;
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
    pub confirm: Option<Confirm>,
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
    changes: BTreeMap<String, Option<String>>,
    #[serde(default)]
    review_error: bool,
}

impl Turn {
    fn bash_snapshot(&mut self, writable: bool) -> Result<Value> {
        let mut files = BTreeMap::new();
        let mut walk = Walk::default();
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
        Ok(json!({"files":files,"writable":writable}))
    }

    fn bash_review(&self, changes: BTreeMap<String, Option<String>>) -> Result<Vec<Pending>> {
        let mut pending = Vec::new();
        let mut paths = HashSet::new();
        if changes.len() > profile::MAX_WRITE_OPERATIONS {
            return Err("Too many Bash changes.".into());
        }
        for (path, text) in changes {
            folder::validate_path(&path)?;
            documents::require_text_path(&path)?;
            if self.ignore().excludes(&path, Kind::File) || !paths.insert(path.to_lowercase()) {
                return Err("An excluded or duplicate path cannot be reviewed.".into());
            }
            let parent = self.folder.plan_parent(&path)?;
            let original = self.folder.snapshot(&path)?;
            match (self.read_versions.get(&path), original.as_ref()) {
                (Some((version, identity)), Some(file))
                    if *version == file.version && *identity == parent.identity() => {}
                (None, None) => {}
                _ => return Err(STALE_READ.into()),
            }
            let policy = self.access.policy();
            let proposal = match text {
                Some(text) if policy.edit != ActionPolicy::Off => {
                    folder::validate_content(&text)?;
                    let before=original.as_ref().and_then(|s|s.text.as_deref()).unwrap_or_default();
                    let hunks=operations::preview_hunks(before,&text)?;
                    Pending::new(&self.folder,Operation::Write{path,text,version:original.map(|s|s.version)},parent,hunks)?
                }
                None if policy.delete != ActionPolicy::Off => {
                    let version=original.ok_or(STALE_READ)?.version;
                    Pending::new(&self.folder,Operation::Delete{path,version},parent,Vec::new())?
                }
                _=>return Err("The change is outside the permitted file actions. Restore it in the workspace.".into()),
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
        self.bash.stopped = true;
        let mut vm = match self.bash.machine.take() {
            Some(vm) => vm,
            None => vm::Machine::start(self.bash_snapshot(policy.writable)?, &self.cancel)?,
        };
        // Each reply replaces the entire diff. Never publish an earlier intermediate state.
        self.proposals.clear();
        let reply: Reply =
            serde_json::from_value(vm.exchange(Some(json!({"command":command})), &self.cancel)?)
                .map_err(|_| "Invalid Bash guest reply.")?;
        self.bash.machine = Some(vm);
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
            completed: reply.code == 0,
            code: reply.code,
        });
        if reply.review_error {
            return Err("Reduce the workspace diff to 20 text files and 2 MiB.".into());
        }
        if policy.writable {
            self.proposals = self.bash_review(reply.changes)?;
        }
        let mut value = json!({"status":if reply.code==0 {"ok"}else{"error"},"exit_code":reply.code,"output":output,"truncated":truncated,"pending_review":self.proposals.len()});
        if truncated && reply.log.len() < 32 {
            value["log"] = json!(reply.log);
        }
        Ok(value)
    }
}
