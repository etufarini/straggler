#[cfg(target_os = "macos")]
use super::recovery::{ArchiveReference, EntryState, RecoveryStore};
use super::{
    folder::{validate_path, CreatedFolder, Folder, ParentPlan, Snapshot, Version},
    operations::{ChangeKind, Operation, Pending},
    trash::Trash,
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
    #[cfg(target_os = "macos")]
    recovery: Option<(PathBuf, Uuid)>,
}

impl Store {
    pub fn new(path: PathBuf, writer: Arc<Mutex<()>>, environment: Environment) -> Self {
        Self {
            path,
            writer,
            environment,
            #[cfg(target_os = "macos")]
            recovery: None,
        }
    }

    #[cfg(target_os = "macos")]
    pub fn with_recovery(mut self, data: PathBuf, chat: Uuid) -> Self {
        self.recovery = Some((data, chat));
        self
    }

    #[cfg(target_os = "macos")]
    pub fn forget_recoverable_change(&self, id: Uuid) -> Result<()> {
        let mut journal = self.load()?;
        let count = journal.changes.len();
        journal.changes.retain(|record| record.summary.id != id);
        let pending = journal
            .pending
            .as_ref()
            .is_some_and(|record| record.summary.id == id);
        if pending {
            journal.pending = None;
        }
        if pending || count != journal.changes.len() {
            self.save(&journal)?;
        }
        Ok(())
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
        #[cfg(target_os = "macos")]
        let before = before.map(|mut original| {
            // The archive holds the original bytes. Keep the existing journal format
            // and its version field so a downgrade can still read older changes.
            if self.recovery.is_some() && matches!(&pending.operation, Operation::Delete { .. }) {
                original.text = None;
            }
            original
        });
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
        };
        let register = |after: Option<Version>| {
            if cancel.is_some_and(CancellationToken::is_cancelled) {
                return Err("The request was stopped.".into());
            }
            let mut record = record;
            record.after = after;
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
                    register(Some(after.clone()))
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
                || register(Some(version.clone())),
            ),
            Operation::Delete { path, version } => {
                self.delete(folder, path, &parent, version, pending.preview.id, || {
                    register(None)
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
                self.undo_record(folder, record)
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
                    #[cfg(target_os = "macos")]
                    if record.summary.kind == ChangeKind::Delete {
                        if let Some((store, chat)) = self.open_recovery()? {
                            if record.archive_state(folder, &store, chat)?
                                == Some(EntryState::Complete)
                            {
                                store.finish(record.summary.id)?;
                            }
                        }
                    }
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

    fn delete(
        &self,
        folder: &Folder,
        path: &str,
        parent: &ParentPlan,
        version: &Version,
        id: Uuid,
        before_move: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        #[cfg(target_os = "macos")]
        if let Some((data, chat)) = &self.recovery {
            return RecoveryStore::open(data)?.put(
                folder,
                path,
                parent,
                version,
                (*chat, id),
                before_move,
            );
        }
        Trash::open(&self.environment)?.put(folder, path, parent, version, id, before_move)
    }

    fn undo_record(&self, folder: &Folder, record: &Record) -> Result<Option<(Version, Version)>> {
        #[cfg(target_os = "macos")]
        {
            if record.summary.kind == ChangeKind::Delete {
                if let Some((mut store, chat)) = self.open_recovery()? {
                    if record.archive_state(folder, &store, chat)?.is_some() {
                        store.restore(folder, record.summary.id)?;
                        return Ok(None);
                    }
                }
            }
            if self.recovery.is_some()
                && record.summary.kind == ChangeKind::Write
                && record.original.is_none()
            {
                if !record.after_matches(folder)? {
                    return Err("The file or its folder changed outside Straggler. The current contents were kept.".into());
                }
                let version = record
                    .after
                    .as_ref()
                    .ok_or("The saved written version is missing.")?;
                self.delete(
                    folder,
                    &record.summary.path,
                    &record.parent,
                    version,
                    record.summary.id,
                    || Ok(()),
                )?;
                return Ok(None);
            }
        }
        record.undo(folder, &self.environment)
    }

    #[cfg(target_os = "macos")]
    fn open_recovery(&self) -> Result<Option<(RecoveryStore, Uuid)>> {
        let Some((data, chat)) = &self.recovery else {
            return Ok(None);
        };
        Ok(RecoveryStore::open_existing(data)?.map(|store| (store, *chat)))
    }

    fn recover(&self, folder: &Folder, journal: &mut Journal) -> Result<()> {
        #[cfg(target_os = "macos")]
        if let Some((store, chat)) = self.open_recovery()? {
            self.recover_archive(folder, journal, &store, chat)?;
        }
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

    #[cfg(target_os = "macos")]
    fn recover_archive(
        &self,
        folder: &Folder,
        journal: &mut Journal,
        store: &RecoveryStore,
        chat: Uuid,
    ) -> Result<()> {
        let mut finished = Vec::new();
        let mut changed = false;
        if let Some(pending) = &journal.pending {
            if pending.root == folder.identity() && pending.summary.kind == ChangeKind::Delete {
                let id = pending.summary.id;
                match pending.archive_state(folder, store, chat)? {
                    Some(EntryState::Available) => {
                        journal.changes.push(journal.pending.take().unwrap());
                        changed = true;
                    }
                    Some(EntryState::Complete | EntryState::Unmoved) => {
                        journal.pending = None;
                        finished.push(id);
                        changed = true;
                    }
                    None => (),
                }
            }
        }
        journal.changes.retain(|entry| {
            if entry.root != folder.identity()
                || !(entry.summary.kind == ChangeKind::Delete
                    || (entry.summary.kind == ChangeKind::Write && entry.original.is_none()))
            {
                return true;
            }
            let id = entry.summary.id;
            // Keep uncertain entries visible so Undo can explain the conflict.
            match entry.archive_state(folder, store, chat) {
                Ok(Some(EntryState::Complete)) => {
                    finished.push(id);
                    changed = true;
                    false
                }
                Ok(Some(EntryState::Available)) if entry.summary.kind == ChangeKind::Write => {
                    changed = true;
                    false
                }
                Ok(Some(EntryState::Unmoved)) if entry.summary.kind == ChangeKind::Write => {
                    finished.push(id);
                    true
                }
                _ => true,
            }
        });
        if changed {
            self.save_bounded(journal)?;
        }
        for id in finished {
            store.finish(id)?;
        }
        Ok(())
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
}

impl Record {
    #[cfg(target_os = "macos")]
    fn archive_state(
        &self,
        folder: &Folder,
        store: &RecoveryStore,
        chat: Uuid,
    ) -> Result<Option<EntryState>> {
        let version = match self.summary.kind {
            ChangeKind::Delete => self.original.as_ref().map(|original| &original.version),
            ChangeKind::Write if self.original.is_none() => self.after.as_ref(),
            _ => None,
        };
        let Some(version) = version else {
            return Ok(None);
        };
        store.state(
            folder,
            (chat, self.summary.id),
            ArchiveReference {
                path: &self.summary.path,
                parent: &self.parent,
                version,
            },
        )
    }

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

    fn undo(
        &self,
        folder: &Folder,
        environment: &Environment,
    ) -> Result<Option<(Version, Version)>> {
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
                    Trash::open(environment)?.put(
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
                Trash::open(environment)?.restore(
                    folder,
                    path,
                    &self.parent,
                    &original.version,
                    self.summary.id,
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

    #[cfg(target_os = "macos")]
    #[test]
    fn archive_reconciles_interrupted_delete_and_restore_journal_writes() {
        let fixture = tempfile::tempdir().unwrap();
        let data = fixture.path().join("data");
        let root = fixture.path().join("linked");
        fs::create_dir(&data).unwrap();
        fs::create_dir(&root).unwrap();
        fs::write(root.join("note.txt"), "Recovery text").unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[&data]).unwrap();
        let path = "note.txt";
        let chat = Uuid::new_v4();
        let store = Store::new(
            data.join("chat/file-tool-journal.json"),
            Arc::default(),
            test_environment(fixture.path()),
        )
        .with_recovery(data.clone(), chat);
        let pending = Pending::new(
            &folder,
            Operation::Delete {
                path: path.into(),
                version: folder.snapshot(path).unwrap().unwrap().version,
            },
            folder.plan_parent(path).unwrap(),
            Vec::new(),
        )
        .unwrap();
        let id = pending.preview.id;
        store
            .apply(&folder, &pending, Uuid::new_v4(), None)
            .unwrap();
        let mut journal = store.load().unwrap();
        assert!(journal.changes[0].original.as_ref().unwrap().text.is_none());
        journal.pending = journal.changes.pop();
        store.save(&journal).unwrap();
        assert!(!root.join(path).exists());
        assert_eq!(store.summary(Some(&folder)).unwrap().changes[0].id, id);

        RecoveryStore::open(&data)
            .unwrap()
            .restore(&folder, id)
            .unwrap();
        assert_eq!(store.load().unwrap().changes[0].summary.id, id);
        assert!(store.summary(Some(&folder)).unwrap().changes.is_empty());
        assert_eq!(
            fs::read_to_string(root.join(path)).unwrap(),
            "Recovery text"
        );
        let recovery = RecoveryStore::open(&data).unwrap();
        assert!(recovery.owner(id).is_err());
    }

    #[cfg(all(target_os = "macos", not(feature = "app-store")))]
    #[test]
    fn macos_undo_reads_legacy_system_trash_when_the_archive_has_no_record() {
        let fixture = tempfile::tempdir().unwrap();
        let data = fixture.path().join("data");
        let root = fixture.path().join("linked");
        fs::create_dir(&data).unwrap();
        fs::create_dir(&root).unwrap();
        fs::write(root.join("legacy.txt"), "Legacy recovery").unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[&data]).unwrap();
        let pending = Pending::new(
            &folder,
            Operation::Delete {
                path: "legacy.txt".into(),
                version: folder.snapshot("legacy.txt").unwrap().unwrap().version,
            },
            folder.plan_parent("legacy.txt").unwrap(),
            Vec::new(),
        )
        .unwrap();
        let store = Store::new(
            data.join("chat/file-tool-journal.json"),
            Arc::default(),
            test_environment(fixture.path()),
        );
        store
            .apply(&folder, &pending, Uuid::new_v4(), None)
            .unwrap();
        let store = store.with_recovery(data, Uuid::new_v4());
        let report = store
            .undo(
                &folder,
                UndoChoice::Operation {
                    id: pending.preview.id,
                },
            )
            .unwrap();
        assert!(report.errors.is_empty());
        assert_eq!(
            fs::read_to_string(root.join("legacy.txt")).unwrap(),
            "Legacy recovery"
        );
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
