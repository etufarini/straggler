use super::folder::{
    allowed_name, metadata_at, open_at, validate_path, DirectoryStream, Folder, ParentPlan, Version,
};
use crate::Result;
use serde::{Deserialize, Serialize};
use std::{
    ffi::{CStr, CString},
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::Path,
};
use uuid::Uuid;

const STORE: &CStr = c"linked-file-recovery";
const RECORD: &CStr = c"record.json";
const STAGE: &CStr = c"record.stage";
const ITEM: &CStr = c"item";
const RECORD_LIMIT: usize = 8 * 1024;
const MAX_ITEMS: usize = 256;
const MAX_BYTES: u64 = 64 * 1024 * 1024;
const FULL: &str =
    "The linked-file recovery store is full. Recover or clear items before deleting more.";
const INVALID: &str = "The saved linked-file recovery record is invalid.";
const CONFLICT: &str =
    "An interrupted linked-file change could not be verified. Any recoverable copy was kept.";

pub(super) struct RecoveryStore {
    directory: File,
    device: u64,
}

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Storing,
    Stored,
    Restoring,
    Purging,
    Complete,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Record {
    chat: Uuid,
    folder_name: String,
    root: (u64, u64),
    path: String,
    parent: ParentPlan,
    version: Version,
    phase: Phase,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum EntryState {
    Unmoved,
    Available,
    Complete,
}

pub(super) struct ArchiveReference<'a> {
    pub path: &'a str,
    pub parent: &'a ParentPlan,
    pub version: &'a Version,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryItem {
    id: Uuid,
    folder_name: String,
    path: String,
    can_delete: bool,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryList {
    items: Vec<RecoveryItem>,
    unavailable: bool,
}

#[derive(PartialEq)]
pub(super) struct RecoveryTarget {
    pub id: Uuid,
    pub root: (u64, u64),
    pub folder: String,
    pub path: String,
}

fn can_purge(record: &Record, item: Option<libc::stat>) -> Result<bool> {
    Ok(match item {
        Some(item) if record.version.matches_entry(&item) && record.phase != Phase::Complete => {
            true
        }
        None if matches!(record.phase, Phase::Storing | Phase::Restoring) => false,
        None if record.phase == Phase::Purging => true,
        _ => return Err(CONFLICT.into()),
    })
}

impl RecoveryStore {
    pub fn open(data: &Path) -> Result<Self> {
        Self::open_at_data(data, true)?.ok_or("Linked-file recovery is unavailable.".into())
    }

    pub fn open_existing(data: &Path) -> Result<Option<Self>> {
        Self::open_at_data(data, false)
    }

    pub fn open_required(data: &Path) -> Result<Self> {
        Self::open_existing(data)?.ok_or("There are no recoverable linked files.".into())
    }

    fn open_at_data(data: &Path, create: bool) -> Result<Option<Self>> {
        if !data.is_absolute() {
            return Err("The linked-file recovery store needs an absolute data directory.".into());
        }
        let parent = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(data)
            .map_err(storage_error)?;
        let metadata = parent.metadata().map_err(storage_error)?;
        if entry_metadata(&parent, STORE)?.is_none() {
            if !create {
                return Ok(None);
            }
            require_owned(&parent, &metadata, 0o022)?;
            match mkdir(&parent, STORE) {
                Ok(()) => (),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
                Err(error) => return Err(storage_error(error)),
            }
            sync_directory(&parent)?;
        } else {
            require_owned(&parent, &metadata, 0o022)?;
        }
        let directory = private_child(&parent, STORE, metadata.dev())?;
        // Serialize capacity checks and record transitions even across processes.
        check(unsafe { libc::flock(directory.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) })
            .map_err(storage_error)?;
        Ok(Some(Self {
            directory,
            device: metadata.dev(),
        }))
    }

    pub fn put(
        &mut self,
        folder: &Folder,
        path: &str,
        parent: &ParentPlan,
        version: &Version,
        (chat, id): (Uuid, Uuid),
        before_move: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        let name = entry_name(id)?;
        if chat.is_nil() {
            return Err(INVALID.into());
        }
        folder.verify_root_path()?;
        let (source, item) = folder.verified_parent(path, parent)?;
        if source.metadata().map_err(storage_error)?.dev() != self.device {
            return Err(
                "The recovery store is on a different filesystem. The item was kept.".into(),
            );
        }
        if &folder.snapshot_at(&source, &item)?.version != version {
            return Err("The file changed. Request a new change.".into());
        }
        let metadata = metadata_at(&source, &item).map_err(storage_error)?;
        if !version.matches_entry(&metadata) {
            return Err("The file changed. Request a new change.".into());
        }
        let payload =
            open_at(&source, &item, libc::O_RDONLY | libc::O_NONBLOCK).map_err(storage_error)?;
        let opened = payload.metadata().map_err(storage_error)?;
        if opened.ino() != metadata.st_ino || opened.dev() != self.device {
            return Err("The file changed. Request a new change.".into());
        }
        sync_directory(&payload)?;
        sync_directory(&source)?;
        let bytes = payload_size(&metadata);
        self.check_capacity(bytes)?;

        mkdir(&self.directory, &name).map_err(storage_error)?;
        let entry = private_child(&self.directory, &name, self.device)?;
        let mut record = Record {
            chat,
            folder_name: folder
                .path()
                .file_name()
                .and_then(|name| name.to_str())
                .filter(|name| allowed_name(name))
                .ok_or(INVALID)?
                .into(),
            root: folder.identity(),
            path: path.into(),
            parent: parent.clone(),
            version: version.clone(),
            phase: Phase::Storing,
        };
        save_record(&entry, &record)?;
        sync_directory(&self.directory)?;

        if let Err(error) = before_move() {
            self.remove_empty_entry(&entry, &name)?;
            return Err(error);
        }
        folder.verify_root_path()?;
        let (source, item) = folder.verified_parent(path, parent)?;
        folder.transfer_verified((&source, &item), (&entry, ITEM), version)?;
        sync_directory(&source)?;
        sync_directory(&entry)?;
        record.phase = Phase::Stored;
        save_record(&entry, &record)
    }

    pub fn selection(&self, ids: &[Uuid], deleting: bool) -> Result<Vec<RecoveryTarget>> {
        let mut seen = std::collections::HashSet::new();
        if ids.is_empty() || ids.len() > MAX_ITEMS {
            return Err(INVALID.into());
        }
        ids.iter()
            .map(|&id| {
                if !seen.insert(id) {
                    return Err(INVALID.into());
                }
                let entry = self.entry(id)?.ok_or(INVALID)?;
                let record = load_record(&entry)?;
                let can_delete = can_purge(&record, entry_metadata(&entry, ITEM)?)?;
                if deleting && !can_delete {
                    return Err(CONFLICT.into());
                }
                Ok(RecoveryTarget {
                    id,
                    root: record.root,
                    folder: record.folder_name,
                    path: record.path,
                })
            })
            .collect()
    }
    pub fn restore(&mut self, folder: &Folder, id: Uuid) -> Result<()> {
        self.restore_checked(folder, id, false)
    }

    pub fn restore_checked(&mut self, folder: &Folder, id: Uuid, preview: bool) -> Result<()> {
        let name = entry_name(id)?;
        let entry = private_child(&self.directory, &name, self.device)?;
        let mut record = load_record(&entry)?;
        if record.root != folder.identity() {
            return Err("Reconnect the original linked folder to restore this item.".into());
        }
        if record.phase == Phase::Complete {
            return Ok(());
        }
        if record.phase == Phase::Purging {
            return Err("Permanent removal of this item was interrupted. Retry the removal from File recovery.".into());
        }
        folder.verify_root_path()?;
        let (target, item) = folder.verified_parent(&record.path, &record.parent)?;
        if entry_metadata(&entry, ITEM)?.is_none() {
            let original_matches = entry_metadata(&target, &item)?.is_some()
                && folder.snapshot_at(&target, &item)?.version == record.version;
            if record.phase == Phase::Stored || !original_matches {
                return Err(CONFLICT.into());
            }
            if preview {
                return Ok(());
            }
            sync_directory(&target)?;
            sync_directory(&entry)?;
            record.phase = Phase::Complete;
            return save_record(&entry, &record);
        }
        if folder.snapshot_at(&entry, ITEM)?.version != record.version {
            return Err(CONFLICT.into());
        }
        if entry_metadata(&target, &item)?.is_some() {
            return Err("The original location is occupied. The recoverable item was kept.".into());
        }
        if preview {
            return Ok(());
        }
        sync_directory(&target)?;

        // A stored payload can survive an interrupted delete or restore. In both
        // cases it remains the source for this retry until the rename succeeds.
        record.phase = Phase::Restoring;
        save_record(&entry, &record)?;
        folder.verify_root_path()?;
        let (target, item) = folder.verified_parent(&record.path, &record.parent)?;
        folder.transfer_verified((&entry, ITEM), (&target, &item), &record.version)?;
        sync_directory(&target)?;
        sync_directory(&entry)?;
        record.phase = Phase::Complete;
        save_record(&entry, &record)
    }

    pub fn owner(&self, id: Uuid) -> Result<Uuid> {
        let entry = self.entry(id)?.ok_or(INVALID)?;
        Ok(load_record(&entry)?.chat)
    }

    pub fn display_name(&self, id: Uuid) -> Result<String> {
        let entry = self.entry(id)?.ok_or(INVALID)?;
        let record = load_record(&entry)?;
        Ok(format!("{}/{}", record.folder_name, record.path))
    }

    pub fn state(
        &self,
        folder: &Folder,
        (chat, id): (Uuid, Uuid),
        expected: ArchiveReference<'_>,
    ) -> Result<Option<EntryState>> {
        let Some(entry) = self.entry(id)? else {
            return Ok(None);
        };
        let record = load_record(&entry)?;
        if record.chat != chat
            || record.root != folder.identity()
            || record.path != expected.path
            || &record.parent != expected.parent
            || &record.version != expected.version
        {
            return Err(CONFLICT.into());
        }
        if record.phase == Phase::Complete {
            return Ok(Some(EntryState::Complete));
        }
        if entry_metadata(&entry, ITEM)?.is_some() {
            if folder.snapshot_at(&entry, ITEM)?.version != record.version {
                return Err(CONFLICT.into());
            }
            return Ok(Some(EntryState::Available));
        }
        folder.verify_root_path()?;
        let (source, item) = folder.verified_parent(&record.path, &record.parent)?;
        if matches!(record.phase, Phase::Stored | Phase::Purging)
            || entry_metadata(&source, &item)?.is_none()
            || folder.snapshot_at(&source, &item)?.version != record.version
        {
            return Err(CONFLICT.into());
        }
        if record.phase == Phase::Storing {
            return Ok(Some(EntryState::Unmoved));
        }
        sync_directory(&source)?;
        Ok(Some(EntryState::Complete))
    }

    pub fn finish(&self, id: Uuid) -> Result<()> {
        let Some(entry) = self.entry(id)? else {
            return Ok(());
        };
        self.remove_empty_entry(&entry, &entry_name(id)?)
    }

    pub fn purge(&mut self, id: Uuid) -> Result<()> {
        let entry = self.entry(id)?.ok_or(INVALID)?;
        let mut record = load_record(&entry)?;
        let item = entry_metadata(&entry, ITEM)?;
        if let Some(item) = item {
            if !record.version.matches_entry(&item) || record.phase == Phase::Complete {
                return Err(CONFLICT.into());
            }
            record.phase = Phase::Purging;
            save_record(&entry, &record)?;
            let current = metadata_at(&entry, ITEM).map_err(storage_error)?;
            if !record.version.matches_entry(&current) {
                return Err(CONFLICT.into());
            }
            let flags = if current.st_mode & libc::S_IFMT == libc::S_IFDIR {
                libc::AT_REMOVEDIR
            } else {
                0
            };
            check(unsafe { libc::unlinkat(entry.as_raw_fd(), ITEM.as_ptr(), flags) })
                .map_err(storage_error)?;
        } else if !matches!(record.phase, Phase::Purging | Phase::Complete) {
            return Err(CONFLICT.into());
        }
        sync_directory(&entry)?;
        record.phase = Phase::Complete;
        save_record(&entry, &record)
    }

    pub fn list(&self, mut forget: impl FnMut(Uuid, Uuid) -> Result<()>) -> Result<RecoveryList> {
        let mut list = RecoveryList::default();
        let mut completed = Vec::new();
        let mut stream = DirectoryStream::open(&self.directory)?;
        let mut scanned = 0;
        while let Some(name) = stream.next()? {
            if name == c"." || name == c".." {
                continue;
            }
            scanned += 1;
            if scanned > MAX_ITEMS * 2 {
                list.unavailable = true;
                break;
            }
            let result = (|| {
                let id = parse_entry_name(name).ok_or(INVALID)?;
                let entry = private_child(&self.directory, name, self.device)?;
                let item = entry_metadata(&entry, ITEM)?;
                if item.is_none() && entry_metadata(&entry, RECORD)?.is_none() {
                    return Ok::<_, String>(None);
                }
                let record = load_record(&entry)?;
                if item.is_none() && record.phase == Phase::Complete {
                    completed.push((record.chat, id));
                    return Ok(None);
                }
                let can_delete = can_purge(&record, item)?;
                Ok(Some(RecoveryItem {
                    id,
                    folder_name: record.folder_name,
                    path: record.path,
                    can_delete,
                }))
            })();
            match result {
                Ok(Some(item)) => list.items.push(item),
                Ok(None) => (),
                Err(_) => list.unavailable = true,
            }
        }
        drop(stream);
        for (chat, id) in completed {
            if forget(chat, id).and_then(|()| self.finish(id)).is_err() {
                list.unavailable = true;
            }
        }
        list.items.sort_by(|left, right| {
            (&left.folder_name, &left.path, left.id).cmp(&(
                &right.folder_name,
                &right.path,
                right.id,
            ))
        });
        Ok(list)
    }

    fn entry(&self, id: Uuid) -> Result<Option<File>> {
        let name = entry_name(id)?;
        if entry_metadata(&self.directory, &name)?.is_none() {
            return Ok(None);
        }
        private_child(&self.directory, &name, self.device).map(Some)
    }

    fn check_capacity(&self, mut bytes: u64) -> Result<()> {
        let mut stream = DirectoryStream::open(&self.directory)?;
        let mut count = 0;
        let mut empty = Vec::new();
        while let Some(name) = stream.next()? {
            if name == c"." || name == c".." {
                continue;
            }
            if parse_entry_name(name).is_none() {
                return Err(INVALID.into());
            }
            let entry = private_child(&self.directory, name, self.device)?;
            if let Some(payload) = entry_metadata(&entry, ITEM)? {
                bytes = bytes.saturating_add(payload_size(&payload));
            } else if entry_metadata(&entry, RECORD)?.is_none() {
                // A crash before publishing a record cannot have moved the item.
                if empty.len() == MAX_ITEMS {
                    return Err(INVALID.into());
                }
                empty.push(name.to_owned());
                continue;
            }
            count += 1;
            if count >= MAX_ITEMS || bytes > MAX_BYTES {
                return Err(FULL.into());
            }
        }
        if bytes > MAX_BYTES {
            return Err(FULL.into());
        }
        drop(stream);
        for name in empty {
            let entry = private_child(&self.directory, &name, self.device)?;
            self.remove_empty_entry(&entry, &name)?;
        }
        Ok(())
    }

    fn remove_empty_entry(&self, entry: &File, name: &CStr) -> Result<()> {
        if entry_metadata(entry, ITEM)?.is_some() {
            return Err(CONFLICT.into());
        }
        // Flush the missing payload before dropping its only recovery record.
        sync_directory(entry)?;
        unlink_file(entry, STAGE)?;
        unlink_file(entry, RECORD)?;
        sync_directory(entry)?;
        check(unsafe {
            libc::unlinkat(
                self.directory.as_raw_fd(),
                name.as_ptr(),
                libc::AT_REMOVEDIR,
            )
        })
        .map_err(storage_error)?;
        sync_directory(&self.directory)
    }
}

fn entry_name(id: Uuid) -> Result<CString> {
    if id.is_nil() {
        return Err("Invalid linked-file recovery identifier.".into());
    }
    Ok(CString::new(id.to_string()).unwrap())
}

fn parse_entry_name(name: &CStr) -> Option<Uuid> {
    let id = Uuid::parse_str(name.to_str().ok()?).ok()?;
    (entry_name(id).ok()?.as_c_str() == name).then_some(id)
}

fn entry_metadata(parent: &File, name: &CStr) -> Result<Option<libc::stat>> {
    match metadata_at(parent, name) {
        Ok(metadata) => Ok(Some(metadata)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(storage_error(error)),
    }
}

fn payload_size(metadata: &libc::stat) -> u64 {
    (metadata.st_size.max(0) as u64).max((metadata.st_blocks.max(0) as u64).saturating_mul(512))
}

fn private_child(parent: &File, name: &CStr, device: u64) -> Result<File> {
    let child = open_at(parent, name, libc::O_RDONLY | libc::O_DIRECTORY).map_err(storage_error)?;
    let metadata = child.metadata().map_err(storage_error)?;
    require_owned(&child, &metadata, 0o077)?;
    if metadata.dev() != device {
        return Err("The recovery directory is on an unexpected filesystem.".into());
    }
    Ok(child)
}

fn require_owned(file: &File, metadata: &std::fs::Metadata, forbidden: u32) -> Result<()> {
    if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & forbidden != 0 {
        return Err("The linked-file recovery directory permissions are unsafe.".into());
    }
    // Darwin ACLs can grant access in addition to the POSIX mode bits.
    unsafe extern "C" {
        fn acl_get_fd_np(fd: libc::c_int, kind: libc::c_int) -> *mut libc::c_void;
        fn acl_free(acl: *mut libc::c_void) -> libc::c_int;
    }
    const ACL_TYPE_EXTENDED: libc::c_int = 0x100;
    let acl = unsafe { acl_get_fd_np(file.as_raw_fd(), ACL_TYPE_EXTENDED) };
    if !acl.is_null() {
        unsafe { acl_free(acl) };
        return Err(
            "Linked-file recovery needs storage without an extended access control list.".into(),
        );
    }
    match io::Error::last_os_error().kind() {
        io::ErrorKind::NotFound => Ok(()),
        _ => Err("Cannot verify linked-file recovery storage permissions.".into()),
    }
}

fn load_record(entry: &File) -> Result<Record> {
    let file = open_at(entry, RECORD, libc::O_RDONLY | libc::O_NONBLOCK).map_err(storage_error)?;
    let metadata = file.metadata().map_err(storage_error)?;
    if !metadata.is_file() || metadata.nlink() != 1 {
        return Err(INVALID.into());
    }
    require_owned(&file, &metadata, 0o077)?;
    let mut bytes = Vec::new();
    file.take((RECORD_LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(storage_error)?;
    if bytes.len() > RECORD_LIMIT {
        return Err(INVALID.into());
    }
    let record: Record = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if record.chat.is_nil() || !allowed_name(&record.folder_name) {
        return Err(INVALID.into());
    }
    validate_path(&record.path).map_err(|_| INVALID)?;
    Ok(record)
}

fn save_record(entry: &File, record: &Record) -> Result<()> {
    let bytes = serde_json::to_vec(record).map_err(|_| INVALID)?;
    if bytes.len() > RECORD_LIMIT {
        return Err(INVALID.into());
    }
    unlink_file(entry, STAGE)?;
    let directory = entry.as_raw_fd();
    let fd = unsafe {
        libc::openat(
            directory,
            STAGE.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_CLOEXEC | libc::O_NOFOLLOW,
            0o600,
        )
    };
    check(fd).map_err(storage_error)?;
    let mut file = unsafe { File::from_raw_fd(fd) };
    file.write_all(&bytes).map_err(storage_error)?;
    sync_directory(&file)?;
    check(unsafe { libc::renameat(directory, STAGE.as_ptr(), directory, RECORD.as_ptr()) })
        .map_err(storage_error)?;
    sync_directory(entry)
}

fn mkdir(parent: &File, name: &CStr) -> io::Result<()> {
    check(unsafe { libc::mkdirat(parent.as_raw_fd(), name.as_ptr(), 0o700) })
}

fn unlink_file(parent: &File, name: &CStr) -> Result<()> {
    match check(unsafe { libc::unlinkat(parent.as_raw_fd(), name.as_ptr(), 0) }) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(storage_error(error)),
    }
}

fn sync_directory(directory: &File) -> Result<()> {
    // F_FULLFSYNC requests a storage flush as well as flushing filesystem state.
    check(unsafe { libc::fcntl(directory.as_raw_fd(), libc::F_FULLFSYNC) }).map_err(storage_error)
}

fn check(status: libc::c_int) -> io::Result<()> {
    if status < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

fn storage_error(error: io::Error) -> String {
    format!("Linked-file recovery is unavailable: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, path::PathBuf};

    struct Fixture {
        _root: tempfile::TempDir,
        linked: PathBuf,
        data: PathBuf,
        folder: Folder,
        chat: Uuid,
    }

    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let linked = root.path().join("linked");
            let data = root.path().join("data");
            fs::create_dir(&linked).unwrap();
            fs::create_dir(&data).unwrap();
            let (folder, _) = Folder::open(&linked, root.path(), &[&data]).unwrap();
            Self {
                _root: root,
                linked,
                data,
                folder,
                chat: Uuid::new_v4(),
            }
        }

        fn store(&self) -> RecoveryStore {
            RecoveryStore::open(&self.data).unwrap()
        }

        fn record(&self, path: &str, phase: Phase) -> Record {
            Record {
                chat: self.chat,
                folder_name: "linked".into(),
                root: self.folder.identity(),
                path: path.into(),
                parent: self.folder.plan_parent(path).unwrap(),
                version: self.folder.snapshot(path).unwrap().unwrap().version,
                phase,
            }
        }

        fn entry(&self, id: Uuid) -> PathBuf {
            self.data.join(STORE.to_str().unwrap()).join(id.to_string())
        }

        fn put(&self, store: &mut RecoveryStore, id: Uuid, path: &str) -> Result<()> {
            let record = self.record(path, Phase::Storing);
            store.put(
                &self.folder,
                path,
                &record.parent,
                &record.version,
                (self.chat, id),
                || Ok(()),
            )
        }

        fn prepare(&self, store: &RecoveryStore, id: Uuid, record: &Record) -> File {
            let name = entry_name(id).unwrap();
            mkdir(&store.directory, &name).unwrap();
            let entry = private_child(&store.directory, &name, store.device).unwrap();
            save_record(&entry, record).unwrap();
            entry
        }
    }

    #[test]
    fn restores_file_metadata_and_empty_folder_after_reopen() {
        let fixture = Fixture::new();
        let file = fixture.linked.join("note.txt");
        let folder = fixture.linked.join("empty");
        fs::write(&file, "Disposable text").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
        fs::create_dir(&folder).unwrap();
        let original = fs::metadata(&file).unwrap();
        let initial_folder = fs::metadata(&folder).unwrap();
        let file_id = Uuid::new_v4();
        let folder_id = Uuid::new_v4();
        let mut store = fixture.store();
        fixture.put(&mut store, file_id, "note.txt").unwrap();
        fixture.put(&mut store, folder_id, "empty").unwrap();
        assert!(!file.exists() && !folder.exists());
        assert!(RecoveryStore::open(&fixture.data).is_err());
        drop(store);

        let mut reopened = fixture.store();
        reopened.restore(&fixture.folder, file_id).unwrap();
        reopened.restore(&fixture.folder, folder_id).unwrap();
        let restored = fs::metadata(&file).unwrap();
        assert_eq!(fs::read_to_string(file).unwrap(), "Disposable text");
        assert_eq!(
            (restored.ino(), restored.mode()),
            (original.ino(), original.mode())
        );
        assert_eq!(fs::metadata(folder).unwrap().ino(), initial_folder.ino());
        reopened.finish(file_id).unwrap();
        reopened.finish(folder_id).unwrap();
        assert!(!fixture.entry(file_id).exists() && !fixture.entry(folder_id).exists());
    }

    #[test]
    fn reconciles_both_sides_of_interrupted_moves() {
        let fixture = Fixture::new();
        let path = "note.txt";
        let file = fixture.linked.join(path);
        fs::write(&file, "Disposable text").unwrap();
        for (phase, moved) in [
            (Phase::Storing, false),
            (Phase::Storing, true),
            (Phase::Restoring, false),
            (Phase::Restoring, true),
        ] {
            let store = fixture.store();
            let id = Uuid::new_v4();
            let record = fixture.record(path, phase);
            let entry = fixture.prepare(&store, id, &record);
            let (parent, name) = fixture
                .folder
                .verified_parent(path, &record.parent)
                .unwrap();
            let in_store = (phase == Phase::Storing) == moved;
            if in_store {
                fixture
                    .folder
                    .transfer_verified((&parent, &name), (&entry, ITEM), &record.version)
                    .unwrap();
            }
            drop(store);
            let mut store = fixture.store();
            store.restore(&fixture.folder, id).unwrap();
            store.finish(id).unwrap();
            assert_eq!(fs::read_to_string(&file).unwrap(), "Disposable text");
            assert!(!fixture.entry(id).exists());
        }
    }

    #[test]
    fn retries_an_interrupted_record_write_without_moving_an_unverified_item() {
        let fixture = Fixture::new();
        let file = fixture.linked.join("note.txt");
        fs::write(&file, "Disposable text").unwrap();
        let store = fixture.store();
        let id = Uuid::new_v4();
        mkdir(&store.directory, &entry_name(id).unwrap()).unwrap();
        fs::write(fixture.entry(id).join("record.stage"), b"{").unwrap();
        drop(store);
        let mut store = fixture.store();
        assert_eq!(fs::read_to_string(&file).unwrap(), "Disposable text");
        fixture.put(&mut store, id, "note.txt").unwrap();
        assert!(!fixture.entry(id).join("record.stage").exists());
        assert!(fixture.entry(id).join("item").exists());
        store.restore(&fixture.folder, id).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "Disposable text");
    }

    #[test]
    fn preserves_payload_on_conflict_and_rejects_malformed_records() {
        let fixture = Fixture::new();
        let file = fixture.linked.join("note.txt");
        fs::write(&file, "Disposable text").unwrap();
        let id = Uuid::new_v4();
        let mut store = fixture.store();
        fixture.put(&mut store, id, "note.txt").unwrap();
        fs::write(&file, "Different text").unwrap();
        let error = store.restore(&fixture.folder, id).unwrap_err();
        assert!(error.contains("occupied"));
        assert_eq!(fs::read_to_string(&file).unwrap(), "Different text");
        assert_eq!(
            fs::read_to_string(fixture.entry(id).join("item")).unwrap(),
            "Disposable text"
        );

        let record = fixture.entry(id).join("record.json");
        let mut data: serde_json::Value =
            serde_json::from_slice(&fs::read(&record).unwrap()).unwrap();
        data["path"] = "../outside".into();
        fs::write(record, serde_json::to_vec(&data).unwrap()).unwrap();
        assert_eq!(store.restore(&fixture.folder, id).unwrap_err(), INVALID);
        assert!(fixture.entry(id).join("item").exists());
        assert!(store.restore(&fixture.folder, Uuid::nil()).is_err());
    }

    #[test]
    fn preserves_an_interrupted_payload_with_unknown_contents() {
        let fixture = Fixture::new();
        let file = fixture.linked.join("note.txt");
        fs::write(&file, "Disposable text").unwrap();
        let id = Uuid::new_v4();
        let mut store = fixture.store();
        let record = fixture.record("note.txt", Phase::Restoring);
        fixture.put(&mut store, id, "note.txt").unwrap();
        let name = entry_name(id).unwrap();
        let entry = private_child(&store.directory, &name, store.device).unwrap();
        save_record(&entry, &record).unwrap();
        let payload = fixture.entry(id).join("item");
        fs::write(&payload, "Different text").unwrap();

        assert_eq!(store.restore(&fixture.folder, id).unwrap_err(), CONFLICT);
        assert!(!file.exists() && fixture.entry(id).join("record.json").exists());
        assert_eq!(fs::read_to_string(payload).unwrap(), "Different text");
    }

    #[test]
    fn checks_changed_source_changed_parent_and_cancellation() {
        let fixture = Fixture::new();
        let path = "nested/note.txt";
        let parent = fixture.linked.join("nested");
        let file = fixture.linked.join(path);
        fs::create_dir(&parent).unwrap();
        fs::write(&file, "Disposable text").unwrap();
        let record = fixture.record(path, Phase::Storing);
        let mut store = fixture.store();
        let id = Uuid::new_v4();
        fs::write(&file, "Changed text").unwrap();
        assert!(store
            .put(
                &fixture.folder,
                path,
                &record.parent,
                &record.version,
                (fixture.chat, id),
                || Ok(())
            )
            .is_err());
        assert!(!fixture.entry(id).exists());
        let record = fixture.record(path, Phase::Storing);
        assert!(store
            .put(
                &fixture.folder,
                path,
                &record.parent,
                &record.version,
                (fixture.chat, id),
                || Err("The request was stopped.".into())
            )
            .is_err());
        assert!(file.exists() && !fixture.entry(id).exists());
        fixture.put(&mut store, id, path).unwrap();
        let other = Fixture::new();
        let denied = store.restore(&other.folder, id).unwrap_err();
        assert!(denied.contains("original linked folder"));
        assert!(fixture.entry(id).join("item").exists());
        fs::rename(&parent, fixture.linked.join("renamed")).unwrap();
        fs::create_dir(parent).unwrap();
        assert!(store.restore(&fixture.folder, id).is_err());
        assert!(!file.exists() && fixture.entry(id).join("item").exists());
    }

    #[test]
    fn refuses_unsafe_storage_and_cross_filesystem_moves() {
        let fixture = Fixture::new();
        let root = fixture.data.join(STORE.to_str().unwrap());
        std::os::unix::fs::symlink(&fixture.linked, &root).unwrap();
        assert!(RecoveryStore::open(&fixture.data).is_err());
        fs::remove_file(&root).unwrap();
        let mut store = fixture.store();
        fs::write(fixture.linked.join("note.txt"), "Disposable text").unwrap();
        store.device ^= 1;
        let error = fixture
            .put(&mut store, Uuid::new_v4(), "note.txt")
            .unwrap_err();
        assert!(error.contains("different filesystem"));
        assert!(fixture.linked.join("note.txt").exists());
        drop(store);
        fs::set_permissions(root, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(RecoveryStore::open(&fixture.data).is_err());
    }

    #[test]
    fn keeps_source_when_item_or_byte_limit_is_reached() {
        let fixture = Fixture::new();
        let file = fixture.linked.join("note.txt");
        fs::write(&file, "Disposable text").unwrap();
        let mut store = fixture.store();
        let record = fixture.record("note.txt", Phase::Stored);
        let large = Uuid::new_v4();
        fixture.prepare(&store, large, &record);
        let payload = fixture.entry(large).join("item");
        File::create(payload).unwrap().set_len(MAX_BYTES).unwrap();
        let id = Uuid::new_v4();
        assert_eq!(fixture.put(&mut store, id, "note.txt").unwrap_err(), FULL);
        assert!(file.exists() && !fixture.entry(id).exists());
        fs::remove_dir_all(fixture.entry(large)).unwrap();
        for _ in 0..MAX_ITEMS {
            fixture.prepare(&store, Uuid::new_v4(), &record);
        }
        assert_eq!(fixture.put(&mut store, id, "note.txt").unwrap_err(), FULL);
        assert!(file.exists() && !fixture.entry(id).exists());
    }
}
