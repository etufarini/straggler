use super::*;

type Changes = BTreeMap<String, Option<String>>;
type Files = BTreeMap<String, Arc<str>>;

// Never resolve a model read against the host in Bash mode. Rebuild the view
// from the initial snapshot and the full, validated diff after each command.
#[derive(Default)]
pub(in crate::file_tools) struct Workspace {
    original: Files,
    current: Files,
    changes: Changes,
    pub(super) changed: bool,
    invalidated: Vec<String>,
    read: HashSet<String>,
    invalid: bool,
    approximate: HashSet<String>,
}

impl Workspace {
    pub(super) fn install(&mut self, files: BTreeMap<String, String>) {
        self.original = files
            .into_iter()
            .map(|(path, text)| (path, Arc::from(text)))
            .collect();
        self.current = self.original.clone();
    }

    fn replace(&mut self, changes: Changes) {
        let mut files = self.original.clone();
        for (path, text) in &changes {
            if let Some(text) = text {
                files.insert(path.clone(), Arc::from(text.as_str()));
            } else {
                files.remove(path);
            }
        }
        self.invalidated = self
            .read
            .iter()
            .filter(|path| files.get(*path) != self.current.get(*path))
            .cloned()
            .collect();
        for path in &self.invalidated {
            self.read.remove(path);
        }
        self.approximate.retain(|path| changes.contains_key(path));
        self.current = files;
        self.changed = self.changes != changes;
        self.changes = changes;
        self.invalid = false;
    }

    pub(in crate::file_tools) fn text(&self, path: &str) -> Result<Arc<str>> {
        folder::validate_path(path)?;
        self.current
            .get(path)
            .cloned()
            .ok_or_else(|| "No such text file in the isolated workspace.".into())
    }

    pub(in crate::file_tools) fn kind(&self, path: &str) -> Result<Kind> {
        if path == "." {
            return Ok(Kind::Directory);
        }
        folder::validate_path(path)?;
        if self.current.contains_key(path) {
            return Ok(Kind::File);
        }
        let prefix = format!("{path}/");
        if self
            .current
            .range(prefix.clone()..)
            .next()
            .is_some_and(|(key, _)| key.starts_with(&prefix))
        {
            return Ok(Kind::Directory);
        }
        Err("No such path in the isolated workspace.".into())
    }

    pub(in crate::file_tools) fn entries(&self, path: &str) -> Vec<Entry> {
        let prefix = if path == "." {
            String::new()
        } else {
            format!("{path}/")
        };
        let mut entries = BTreeMap::new();
        for (name, text) in self.current.range(prefix.clone()..) {
            let Some(relative) = name.strip_prefix(&prefix) else {
                break;
            };
            let (name, kind, bytes) = match relative.split_once('/') {
                Some((dir, _)) => (dir, Kind::Directory, 0),
                None => (relative, Kind::File, text.len() as u64),
            };
            entries.entry(name).or_insert_with(|| Entry {
                name: name.into(),
                kind,
                bytes,
            });
        }
        entries.into_values().collect()
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateReply {
    updated: bool,
    #[serde(default)]
    review_error: bool,
    changes: Option<Changes>,
}

impl Turn {
    pub(in crate::file_tools) fn workspace(&self) -> Option<&Workspace> {
        self.bash.machine.as_ref().map(|_| &self.bash.workspace)
    }

    pub(crate) fn invalidated_reads(&self) -> &[String] {
        &self.bash.workspace.invalidated
    }

    pub(in crate::file_tools) fn workspace_read(&mut self, path: String) {
        self.bash.workspace.read.insert(path);
    }

    pub(in crate::file_tools) fn ensure_workspace(&mut self) -> Result<()> {
        if self.bash.stopped {
            return Err("This Bash session has ended.".into());
        }
        if self.bash.machine.is_none() {
            let writable = self.access.bash.ok_or("Run Bash is off.")?.writable;
            let snapshot = self.bash_snapshot(writable)?;
            self.bash.machine = Some(vm::Machine::start(snapshot, &self.cancel)?);
        }
        Ok(())
    }

    pub(in crate::file_tools) fn require_workspace_view(&mut self) -> Result<()> {
        self.ensure_workspace()?;
        if self.bash.workspace.invalid {
            return Err("The workspace diff cannot be reviewed. Use Bash to fix it before using file tools.".into());
        }
        Ok(())
    }

    pub(super) fn refresh_workspace(
        &mut self,
        changes: Option<Changes>,
        review_error: bool,
    ) -> Result<()> {
        self.bash.workspace.invalid = true;
        self.activity.workspace_status =
            Some("The workspace diff could not be validated. No changes are available to apply.");
        self.proposals.clear();
        if review_error {
            return Err(
                "Restore regular text files and reduce the workspace diff to 20 files and 2 MiB."
                    .into(),
            );
        }
        let changes = changes.ok_or("Missing workspace diff.")?;
        let mut proposals = self.bash_review(&changes)?;
        self.bash.workspace.replace(changes);
        for pending in &mut proposals {
            pending.preview.approximate = self
                .bash
                .workspace
                .approximate
                .contains(&pending.preview.path);
        }
        self.activity.workspace_status = if proposals.is_empty() {
            None
        } else if self.bash.workspace.changed {
            Some("Workspace changes await review. No subsequent command has checked this version.")
        } else {
            match self.activity.executions.last() {
                Some(command) if command.code == 0 => Some(
                    "Workspace changes await review. The last command exited successfully without changing the diff."
                ),
                Some(_) => Some("Workspace changes await review. The last command failed."),
                None => None,
            }
        };
        self.proposals = proposals;
        Ok(())
    }

    pub(in crate::file_tools) fn workspace_update(
        &mut self,
        name: &str,
        arguments: &str,
    ) -> Result<Value> {
        if self.writes >= profile::MAX_WRITE_OPERATIONS {
            return Err("This message has reached the limit of 20 file changes.".into());
        }
        let view = &self.bash.workspace;
        let mut destination = None;
        let (path, text, approximate) = match name {
            "edit_file" => {
                let args: Edit = parse(arguments)?;
                let path = args.path.clone();
                let (text, approximate) =
                    operations::replace_text(&view.text(&path)?, &mut args.substitutions()?)?;
                (path, Some(text), approximate)
            }
            "write_file" => {
                let args: Write = parse(arguments)?;
                if view.current.contains_key(&args.path) && !view.read.contains(&args.path) {
                    return Err(OVERWRITE_NEEDS_READ.into());
                }
                (args.path, Some(args.text), false)
            }
            "move_file" => {
                let args: Move = parse(arguments)?;
                view.text(&args.from)?;
                folder::validate_path(&args.to)?;
                documents::require_text_path(&args.to)?;
                if view.kind(&args.to).is_ok() {
                    return Err("The destination already exists.".into());
                }
                destination = Some(args.to);
                (args.from, None, false)
            }
            "delete_file" => {
                let args: Delete = parse(arguments)?;
                view.text(&args.path)?;
                (args.path, None, false)
            }
            _ => return Err(UNAVAILABLE_TOOL.into()),
        };
        folder::validate_path(&path)?;
        documents::require_text_path(&path)?;
        let before = view.current.get(&path).map(AsRef::as_ref);
        if before == text.as_deref() {
            return Err("The file already contains this text.".into());
        }
        let mut expected = view.changes.clone();
        if text.as_deref() == view.original.get(&path).map(AsRef::as_ref) {
            expected.remove(&path);
        } else {
            expected.insert(path.clone(), text.clone());
        }
        if let Some(to) = &destination {
            let source = view.text(&path)?;
            if view.original.get(to) == Some(&source) {
                expected.remove(to);
            } else {
                expected.insert(to.clone(), Some(source.to_string()));
            }
        }
        let request =
            json!({"update":{"path":path,"before":before,"text":text,"destination":destination}});
        // Check host versions, action permissions and review limits before
        // asking the guest to change anything. Never interpolate shell text.
        self.bash_review(&expected)?;
        self.writes += 1;
        self.bash
            .begin_exchange(&mut self.proposals, &mut self.activity);
        let reply: UpdateReply = serde_json::from_value(
            self.bash
                .machine
                .as_mut()
                .ok_or(UNAVAILABLE_TOOL)?
                .exchange(Some(request), &self.cancel)?,
        )
        .map_err(|_| "Invalid workspace update reply.")?;
        self.bash.stopped = false;
        let verified = if reply.updated {
            &expected
        } else {
            &self.bash.workspace.changes
        };
        if reply.changes.as_ref() != Some(verified) {
            self.bash.workspace.invalid = true;
            return Err("Workspace update could not be verified. Inspect it with Bash.".into());
        }
        if reply.updated {
            if approximate {
                self.bash.workspace.approximate.insert(path.clone());
            }
            if let Some(to) = &destination {
                if self.bash.workspace.approximate.remove(&path) {
                    self.bash.workspace.approximate.insert(to.clone());
                }
            }
        }
        self.refresh_workspace(reply.changes, reply.review_error)?;
        if !reply.updated {
            return Err("Workspace update refused. Check the path and read the file again.".into());
        }
        let pending = self.bash.workspace.changes.contains_key(&path)
            || destination
                .as_ref()
                .is_some_and(|to| self.bash.workspace.changes.contains_key(to));
        Ok(
            json!({"status":if pending {"pending_review"}else{"ok"},"path":path,"workspace_changed":true,
            "pending_review":self.proposals.len(),"message":"Updated only the isolated workspace. Host changes require approval."}),
        )
    }
}
