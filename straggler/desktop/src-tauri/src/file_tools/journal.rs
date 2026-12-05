use super::{
    folder::{validate_path, CreatedFolder, Folder, ParentPlan, Snapshot, Version},
    operations::{ChangeKind, Operation, Pending},
    trash::{Location, Trash},
};
use crate::{configuration::environment::Environment, files, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, OpenOptions},
    io::{ErrorKind, Read},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const JOURNAL_LIMIT: usize = 16 * 1024 * 1024;
const MAX_PENDING_BYTES: usize = 8 * 1024 * 1024;
const MAX_CHANGES: usize = 1024;

#[derive(Clone)]
pub(super) struct Store {
    path: PathBuf,
    writer: Arc<Mutex<()>>,
    environment: Environment,
    #[cfg(test)]
    mac_trash: Option<super::trash::MacTrash>,
}

impl Store {
    pub fn new(path: PathBuf, writer: Arc<Mutex<()>>, environment: Environment) -> Self {
        Self {
            path,
            writer,
            environment,
            #[cfg(test)]
            mac_trash: None,
        }
    }

    fn trash(&self) -> Result<Trash> {
        #[cfg(test)]
        if let Some(trash) = &self.mac_trash {
            return Ok(Trash::with_macos(trash.clone()));
        }
        Trash::open(&self.environment)
    }

    pub fn apply(
        &self,
        folder: &Folder,
        pending: &Pending,
        message: Uuid,
        cancel: Option<&CancellationToken>,
    ) -> Result<()> {
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        self.apply_unlocked(folder, pending, message, cancel)
    }

    pub fn apply_unlocked(
        &self,
        folder: &Folder,
        pending: &Pending,
        message: Uuid,
        cancel: Option<&CancellationToken>,
    ) -> Result<()> {
        let mut journal = self.load()?;
        self.recover(folder, &mut journal)?;
        let created = || {
            journal
                .changes
                .iter()
                .filter(|record| {
                    record.summary.message_id == message && record.root == folder.identity()
                })
                .flat_map(|record| record.created.iter().cloned())
        };
        let parent =
            folder.reconcile_parent(pending.operation.path(), &pending.parent, created())?;
        let destination_parent = pending
            .operation
            .destination()
            .zip(pending.destination_parent.as_ref())
            .map(|(path, plan)| folder.reconcile_parent(path, plan, created()))
            .transpose()?;
        let before = pending.check_original(folder)?;
        let record = Record {
            summary: Change {
                id: pending.preview.id,
                message_id: message,
                path: pending.preview.path.clone(),
                destination: pending.preview.destination.clone(),
                kind: pending.preview.kind,
            },
            root: folder.identity(),
            original: before,
            after: None,
            parent: parent.clone(),
            destination_parent: destination_parent.clone(),
            created: Vec::new(),
            trash_location: None,
        };
        let register = |after: Option<Version>, trash_location: Option<Location>| {
            if cancel.is_some_and(CancellationToken::is_cancelled) {
                return Err("The request was stopped.".into());
            }
            let mut record = record;
            record.after = after;
            record.trash_location = trash_location;
            record.created = folder.created_folders(&record.parent)?;
            record.parent = folder.plan_parent(&record.summary.path)?;
            if let Some(path) = &record.summary.destination {
                if let Some(plan) = &record.destination_parent {
                    record.created.extend(folder.created_folders(plan)?);
                }
                record.destination_parent = Some(folder.plan_parent(path)?);
            }
            journal.pending = Some(record);
            self.save(&journal)
        };

        let result = match &pending.operation {
            Operation::Write {
                path,
                text,
                version,
            } => folder
                .write_planned(path, text, version.as_ref(), &parent, |after| {
                    register(Some(after.clone()), None)
                })
                .map(|_| ()),
            Operation::Move { from, to, version } => folder.move_planned(
                (from, &parent),
                (
                    to,
                    destination_parent
                        .as_ref()
                        .ok_or("The move destination is missing.")?,
                ),
                version,
                || register(Some(version.clone()), None),
            ),
            Operation::Delete { path, version } => {
                let trash = self.trash()?;
                trash
                    .put(folder, path, &parent, version, pending.preview.id, || {
                        register(None, trash.pending_location())
                    })
                    .map(|location| {
                        if let Some((record, location)) = journal.pending.as_mut().zip(location) {
                            record.trash_location = Some(location);
                        }
                    })
            }
        };

        if journal.pending.is_some() {
            if result.is_ok() {
                journal.changes.push(journal.pending.take().unwrap());
                self.save_bounded(&mut journal)?;
            } else {
                // Publication can fail after a rename, for example when cleanup
                // of a displaced original fails. Keep any uncertain record.
                let _ = self.recover(folder, &mut journal);
            }
        }
        result
    }

    pub fn summary(&self, folder: Option<&Folder>) -> Result<ChangeLog> {
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let mut journal = self.load()?;
        if let Some(folder) = folder {
            self.recover(folder, &mut journal)?;
        }
        Ok(journal.summary(folder))
    }

    pub fn undo(&self, folder: &Folder, choice: UndoChoice) -> Result<UndoReport> {
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let mut journal = self.load()?;
        self.recover(folder, &mut journal)?;
        let mut blocked = HashSet::new();
        let started = journal
            .changes
            .iter()
            .position(|record| {
                record.root == folder.identity()
                    && match choice {
                        UndoChoice::Operation { id } => record.summary.id == id,
                        UndoChoice::Message { id } | UndoChoice::Restore { id } => {
                            record.summary.message_id == id
                        }
                    }
            })
            .ok_or("This file change is no longer available for the linked folder.")?;
        let mut errors = Vec::new();
        for index in (started..journal.changes.len()).rev() {
            let record = &journal.changes[index];
            if record.root != folder.identity() {
                continue;
            }
            let selected = match choice {
                UndoChoice::Operation { id } => record.summary.id == id,
                UndoChoice::Message { id } => record.summary.message_id == id,
                UndoChoice::Restore { .. } => true,
            };
            if !selected {
                blocked.extend(record.paths().map(str::to_owned));
                continue;
            }
            let result = if record.paths().any(|path| blocked.contains(path)) {
                Err("This path has a newer change that still needs to be undone.".into())
            } else {
                record.undo(folder, self)
            };
            match result {
                Ok(replacement) => {
                    let record = journal.changes.remove(index);
                    folder.remove_created_folders(&record.created);
                    if let Some((before, after)) = replacement {
                        if let Some(previous) =
                            journal.changes[..index].iter_mut().rev().find(|earlier| {
                                earlier.root == record.root
                                    && earlier.final_path() == record.summary.path
                                    && earlier.after.as_ref() == Some(&before)
                            })
                        {
                            previous.after = Some(after);
                        }
                    }
                    self.save(&journal)?;
                }
                Err(error) => {
                    blocked.extend(record.paths().map(str::to_owned));
                    errors.push(UndoError {
                        path: record.summary.path.clone(),
                        message: error,
                    });
                }
            }
        }
        Ok(UndoReport {
            log: journal.summary(Some(folder)),
            errors,
        })
    }

    fn load(&self) -> Result<Journal> {
        self.check_directory()?;
        let file = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&self.path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Journal::default()),
            Err(error) => return Err(format!("Cannot open file change history: {error}")),
        };
        if !file
            .metadata()
            .map_err(|error| error.to_string())?
            .is_file()
        {
            return Err("File change history must be a regular file.".into());
        }
        let mut bytes = Vec::new();
        file.take((JOURNAL_LIMIT + MAX_PENDING_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|error| error.to_string())?;
        if bytes.len() > JOURNAL_LIMIT + MAX_PENDING_BYTES {
            return Err("The saved file change history exceeds its size limit.".into());
        }
        let journal: Journal = serde_json::from_slice(&bytes)
            .map_err(|_| "The saved file change history is invalid.")?;
        for entry in journal.changes.iter().chain(journal.pending.iter()) {
            for path in entry.paths() {
                validate_path(path)?;
            }
            if let Some(location) = &entry.trash_location {
                if entry.summary.kind != ChangeKind::Delete {
                    return Err("The saved Trash location is invalid.".into());
                }
                location.validate()?;
            }
        }
        Ok(journal)
    }

    fn save(&self, journal: &Journal) -> Result<()> {
        let bytes = serde_json::to_vec(journal).map_err(|error| error.to_string())?;
        if bytes.len() > JOURNAL_LIMIT + MAX_PENDING_BYTES {
            return Err("The file change is too large to record for undo.".into());
        }
        let parent = self.check_directory()?;
        fs::DirBuilder::new()
            .mode(0o700)
            .recursive(true)
            .create(parent)
            .map_err(|error| format!("Cannot prepare file change history: {error}"))?;
        files::write_atomic(&self.path, &bytes)
    }

    fn check_directory(&self) -> Result<&Path> {
        let directory = self
            .path
            .parent()
            .ok_or("File change storage is unavailable.")?;
        match fs::symlink_metadata(directory) {
            Ok(metadata) if metadata.is_dir() => Ok(directory),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(directory),
            _ => Err("The file change storage directory is unavailable.".into()),
        }
    }

    fn save_bounded(&self, journal: &mut Journal) -> Result<()> {
        let mut used = serde_json::to_vec(journal)
            .map_err(|error| error.to_string())?
            .len();
        while (used > JOURNAL_LIMIT || journal.changes.len() > MAX_CHANGES)
            && journal.changes.len() > 1
        {
            let discarded = journal.changes.remove(0);
            let bytes = serde_json::to_vec(&discarded)
                .map_err(|error| error.to_string())?
                .len();
            used = used.saturating_sub(bytes);
            journal.discarded = true;
        }
        self.save(journal)
    }

    fn recover(&self, folder: &Folder, journal: &mut Journal) -> Result<()> {
        let Some(pending) = &journal.pending else {
            return Ok(());
        };
        if pending.root != folder.identity() {
            return Err(
                "Reconnect the previous folder to recover an interrupted file change.".into(),
            );
        }
        if pending.after_matches(folder)? {
            journal.changes.push(journal.pending.take().unwrap());
            self.save_bounded(journal)
        } else if pending.before_matches(folder)? {
            journal.pending = None;
            self.save(journal)
        } else {
            Err("An interrupted file change conflicts with the folder’s current contents.".into())
        }
    }
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    changes: Vec<Record>,
    discarded: bool,
    pending: Option<Record>,
}

impl Journal {
    fn summary(&self, folder: Option<&Folder>) -> ChangeLog {
        ChangeLog {
            changes: self
                .changes
                .iter()
                .filter(|record| folder.is_none_or(|folder| folder.identity() == record.root))
                .map(|record| record.summary.clone())
                .collect(),
            discarded: self.discarded,
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Record {
    summary: Change,
    root: (u64, u64),
    original: Option<Snapshot>,
    after: Option<Version>,
    parent: ParentPlan,
    destination_parent: Option<ParentPlan>,
    #[serde(default)]
    created: Vec<CreatedFolder>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    trash_location: Option<Location>,
}

impl Record {
    fn paths(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.summary.path.as_str()).chain(self.summary.destination.as_deref())
    }

    fn final_path(&self) -> &str {
        self.summary
            .destination
            .as_deref()
            .unwrap_or(&self.summary.path)
    }

    fn after_matches(&self, folder: &Folder) -> Result<bool> {
        let path = self.summary.path.as_str();
        if folder.plan_parent(path)? != self.parent {
            return Ok(false);
        }
        let current = folder.snapshot(path)?;
        if let Some(destination) = self.summary.destination.as_deref() {
            Ok(current.is_none()
                && self.destination_parent.as_ref() == Some(&folder.plan_parent(destination)?)
                && folder
                    .snapshot(destination)?
                    .as_ref()
                    .map(|snapshot| &snapshot.version)
                    == self.after.as_ref())
        } else {
            Ok(current.as_ref().map(|snapshot| &snapshot.version) == self.after.as_ref())
        }
    }

    fn before_matches(&self, folder: &Folder) -> Result<bool> {
        let current = folder.snapshot(&self.summary.path)?;
        Ok(current.as_ref().map(|snapshot| &snapshot.version)
            == self.original.as_ref().map(|snapshot| &snapshot.version)
            && if let Some(destination) = self.summary.destination.as_deref() {
                folder.snapshot(destination)?.is_none()
            } else {
                true
            })
    }

    fn undo(&self, folder: &Folder, store: &Store) -> Result<Option<(Version, Version)>> {
        if !self.after_matches(folder)? {
            return Err(
                "The file or its folder changed outside Straggler. The current contents were kept."
                    .into(),
            );
        }
        let path = &self.summary.path;
        match self.summary.kind {
            ChangeKind::Write => {
                let after = self
                    .after
                    .as_ref()
                    .ok_or("The saved written version is missing.")?;
                if let Some(original) = &self.original {
                    let text = original
                        .text
                        .as_deref()
                        .ok_or("The saved original text is missing.")?;
                    let restored =
                        folder.write_planned(path, text, Some(after), &self.parent, |_| Ok(()))?;
                    Ok(Some((original.version.clone(), restored)))
                } else {
                    store.trash()?.put(
                        folder,
                        path,
                        &self.parent,
                        after,
                        Uuid::new_v4(),
                        || Ok(()),
                    )?;
                    Ok(None)
                }
            }
            ChangeKind::Move => {
                let original = self
                    .original
                    .as_ref()
                    .ok_or("The saved original version is missing.")?;
                let source = self
                    .summary
                    .destination
                    .as_deref()
                    .ok_or("The saved move destination is missing.")?;
                let parent = self
                    .destination_parent
                    .as_ref()
                    .ok_or("The saved move folder is missing.")?;
                let version = self
                    .after
                    .as_ref()
                    .ok_or("The saved moved version is missing.")?;
                folder.move_planned((source, parent), (path, &self.parent), version, || Ok(()))?;
                // Undoing a later edit may have replaced the inode at the destination.
                // Carry that version back so earlier changes at the original path can be undone.
                Ok(Some((original.version.clone(), version.clone())))
            }
            ChangeKind::Delete => {
                let original = self
                    .original
                    .as_ref()
                    .ok_or("The saved deleted version is missing.")?;
                store.trash()?.restore(
                    folder,
                    path,
                    &self.parent,
                    &original.version,
                    self.summary.id,
                    self.trash_location.as_ref(),
                )?;
                Ok(None)
            }
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub id: Uuid,
    pub message_id: Uuid,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub destination: Option<String>,
    pub kind: ChangeKind,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeLog {
    pub changes: Vec<Change>,
    pub discarded: bool,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(tag = "scope", rename_all = "snake_case", deny_unknown_fields)]
pub enum UndoChoice {
    Operation { id: Uuid },
    Message { id: Uuid },
    Restore { id: Uuid },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoError {
    pub path: String,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoReport {
    pub log: ChangeLog,
    pub errors: Vec<UndoError>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_tools::trash::{open_directory, MacTrash};
    use std::{collections::BTreeMap, ffi::OsString};

    fn test_environment(base: &std::path::Path) -> Environment {
        Environment::from_variables(
            BTreeMap::from([(OsString::from("HOME"), base.into())]),
            None,
        )
        .unwrap()
    }

    fn edit(folder: &Folder, path: &str, text: &str) -> Pending {
        let parent = folder.plan_parent(path).unwrap();
        let original = folder.read(path).unwrap();
        Pending::new(
            folder,
            Operation::Write {
                path: path.into(),
                text: text.into(),
                version: Some(original.version),
            },
            parent,
            Vec::new(),
        )
        .unwrap()
    }

    fn delete(folder: &Folder, path: &str) -> Pending {
        Pending::new(
            folder,
            Operation::Delete {
                path: path.into(),
                version: folder.snapshot(path).unwrap().unwrap().version,
            },
            folder.plan_parent(path).unwrap(),
            Vec::new(),
        )
        .unwrap()
    }

    fn trash_with_renamed_item(
        path: &Path,
        is_directory: bool,
        verify: &dyn Fn() -> Result<()>,
    ) -> Result<Option<PathBuf>> {
        assert!(!is_directory);
        let directory = path.parent().unwrap().parent().unwrap().join("trash");
        let destination = directory.join("notes 2.txt");
        verify()?;
        fs::rename(path, &destination).unwrap();
        Ok(Some(destination))
    }

    #[test]
    fn mac_trash_persists_the_resulting_path_and_keeps_denied_or_changed_items() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("work");
        let file = root.join("notes.txt");
        let trash = fixture.path().join("trash");
        let occupied = trash.join("notes.txt");
        let moved = trash.join("notes 2.txt");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&trash).unwrap();
        fs::write(&file, "original").unwrap();
        fs::write(&occupied, "already in Trash").unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[]).unwrap();
        let journal = fixture.path().join("data/journal.json");
        let mut store = Store::new(
            journal.clone(),
            Arc::default(),
            test_environment(fixture.path()),
        );
        store.mac_trash = Some(MacTrash::new(
            fixture.path(),
            trash_with_renamed_item,
            open_directory,
        ));
        let operation = delete(&folder, "notes.txt");
        let choice = UndoChoice::Operation {
            id: operation.preview.id,
        };
        store
            .apply(&folder, &operation, Uuid::new_v4(), None)
            .unwrap();
        assert!(!file.exists());
        assert_eq!(fs::read_to_string(&moved).unwrap(), "original");
        drop(store);

        let mut store = Store::new(journal, Arc::default(), test_environment(fixture.path()));
        store.mac_trash = Some(MacTrash::new(
            fixture.path(),
            trash_with_renamed_item,
            |_| Err(std::io::Error::from_raw_os_error(libc::EPERM)),
        ));
        let report = store.undo(&folder, choice).unwrap();
        assert_eq!(
            report.errors[0].message,
            "macOS doesn't let Straggler restore items from the Trash. Use Put Back in Finder."
        );
        assert_eq!(report.log.changes.len(), 1);
        assert!(!file.exists());
        assert_eq!(fs::read_to_string(&moved).unwrap(), "original");

        store.mac_trash = Some(MacTrash::new(
            fixture.path(),
            trash_with_renamed_item,
            open_directory,
        ));
        fs::write(&moved, "externally changed").unwrap();
        let report = store.undo(&folder, choice).unwrap();
        assert!(report.errors[0].message.contains("The file changed"));
        assert_eq!(report.log.changes.len(), 1);
        assert!(!file.exists());
        assert_eq!(fs::read_to_string(&moved).unwrap(), "externally changed");

        fs::write(&moved, "original").unwrap();
        let report = store.undo(&folder, choice).unwrap();
        assert!(report.errors.is_empty());
        assert!(report.log.changes.is_empty());
        assert_eq!(fs::read_to_string(&file).unwrap(), "original");
        assert_eq!(fs::read_to_string(&occupied).unwrap(), "already in Trash");
        assert!(!moved.exists());
    }

    #[test]
    fn mac_trash_rechecks_the_file_and_parent_before_calling_foundation() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("work");
        let parent = root.join("nested");
        let file = parent.join("notes.txt");
        fs::create_dir_all(&parent).unwrap();
        fs::write(&file, "original").unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[]).unwrap();
        let trash = MacTrash::new(
            fixture.path(),
            |_, _, verify| {
                verify()?;
                panic!("The simulated Foundation call should not move an unverified item");
            },
            open_directory,
        );
        let version = folder
            .snapshot("nested/notes.txt")
            .unwrap()
            .unwrap()
            .version;
        let plan = folder.plan_parent("nested/notes.txt").unwrap();
        let changed = trash.put(&folder, "nested/notes.txt", &plan, &version, || {
            fs::write(&file, "late change").unwrap();
            Ok(())
        });
        assert!(changed.err().unwrap().contains("The file changed"));
        assert_eq!(fs::read_to_string(&file).unwrap(), "late change");

        fs::write(&file, "original").unwrap();
        let replaced = trash.put(&folder, "nested/notes.txt", &plan, &version, || {
            fs::rename(&parent, root.join("old")).unwrap();
            fs::create_dir(&parent).unwrap();
            fs::write(&file, "unrelated replacement").unwrap();
            Ok(())
        });
        assert!(replaced.err().unwrap().contains("folder changed"));
        assert_eq!(
            fs::read_to_string(root.join("old/notes.txt")).unwrap(),
            "original"
        );
        assert_eq!(fs::read_to_string(file).unwrap(), "unrelated replacement");
    }

    #[test]
    fn file_tool_restore_replays_later_changes_after_reopening_and_respects_external_edits() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("work");
        fs::create_dir(&root).unwrap();
        let file = root.join("notes.txt");
        fs::write(&file, "original").unwrap();
        let location = fixture.path().join("data/file-tool-journal.json");
        let (folder, _) = Folder::open(&root, fixture.path(), &[]).unwrap();
        let store = Store::new(
            location.clone(),
            Arc::default(),
            test_environment(fixture.path()),
        );
        let first = Uuid::new_v4();
        let second = Uuid::new_v4();
        store
            .apply(
                &folder,
                &edit(&folder, "notes.txt", "first edit"),
                first,
                None,
            )
            .unwrap();
        store
            .apply(
                &folder,
                &edit(&folder, "notes.txt", "second edit"),
                second,
                None,
            )
            .unwrap();
        drop(store);
        drop(folder);

        let store = Store::new(location, Arc::default(), test_environment(fixture.path()));
        let (folder, _) = Folder::open(&root, fixture.path(), &[]).unwrap();
        assert_eq!(store.summary(Some(&folder)).unwrap().changes.len(), 2);
        let report = store
            .undo(&folder, UndoChoice::Restore { id: first })
            .unwrap();
        assert!(report.errors.is_empty());
        assert_eq!(fs::read_to_string(&file).unwrap(), "original");

        let third = Uuid::new_v4();
        store
            .apply(
                &folder,
                &edit(&folder, "notes.txt", "third edit"),
                third,
                None,
            )
            .unwrap();
        fs::write(&file, "external change").unwrap();
        let report = store
            .undo(&folder, UndoChoice::Message { id: third })
            .unwrap();
        assert_eq!(report.errors[0].path, "notes.txt");
        assert_eq!(report.log.changes.len(), 1);
        assert_eq!(fs::read_to_string(&file).unwrap(), "external change");
    }

    #[test]
    fn file_tool_restore_replays_edits_on_both_sides_of_a_move() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("work");
        fs::create_dir(&root).unwrap();
        let file = root.join("notes.txt");
        fs::write(&file, "original").unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[]).unwrap();
        let store = Store::new(
            fixture.path().join("data/file-tool-journal.json"),
            Arc::default(),
            test_environment(fixture.path()),
        );
        let first = Uuid::new_v4();
        store
            .apply(
                &folder,
                &edit(&folder, "notes.txt", "first edit"),
                first,
                None,
            )
            .unwrap();
        let original = folder.read("notes.txt").unwrap();
        let rename = Pending::new(
            &folder,
            Operation::Move {
                from: "notes.txt".into(),
                to: "renamed.txt".into(),
                version: original.version,
            },
            folder.plan_parent("notes.txt").unwrap(),
            Vec::new(),
        )
        .unwrap();
        store.apply(&folder, &rename, Uuid::new_v4(), None).unwrap();
        store
            .apply(
                &folder,
                &edit(&folder, "renamed.txt", "second edit"),
                Uuid::new_v4(),
                None,
            )
            .unwrap();

        let report = store
            .undo(&folder, UndoChoice::Restore { id: first })
            .unwrap();
        assert_eq!(fs::read_to_string(file).unwrap(), "original");
        assert!(!root.join("renamed.txt").exists());
        assert!(report.errors.is_empty());
        assert!(report.log.changes.is_empty());
    }
}
