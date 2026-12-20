use super::profile::MAX_FILE_BYTES;
use crate::Result;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    ffi::{CStr, CString},
    fs::{File, Metadata, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub(super) const MAX_ENTRIES: usize = 2048;
pub(super) const MAX_DEPTH: usize = 12;

pub(super) struct Folder {
    root: File,
    device: u64,
    inode: u64,
    path: PathBuf,
}

pub(super) struct TextFile {
    pub text: String,
    pub version: Version,
    pub parent_identity: (u64, u64),
    file: File,
}

pub(super) struct FileBytes {
    pub bytes: Vec<u8>,
    pub version: Version,
    pub parent_identity: (u64, u64),
    file: File,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Version {
    device: u64,
    inode: u64,
    mode: u32,
    uid: u32,
    gid: u32,
    hash: [u8; 32],
}

#[cfg(target_os = "macos")]
impl Version {
    pub(super) fn matches_entry(&self, entry: &libc::stat) -> bool {
        let kind = entry.st_mode & libc::S_IFMT;
        (kind == libc::S_IFDIR || (kind == libc::S_IFREG && entry.st_nlink == 1))
            && self.device == file_device(entry)
            && self.inode == entry.st_ino
            && self.mode == u32::from(entry.st_mode)
            && self.uid == entry.st_uid
            && self.gid == entry.st_gid
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Snapshot {
    pub version: Version,
    pub text: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct ParentPlan {
    anchor: String,
    identity: (u64, u64),
    pub missing: Vec<String>,
}

impl ParentPlan {
    pub fn identity(&self) -> (u64, u64) {
        self.identity
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct CreatedFolder {
    pub path: String,
    pub identity: (u64, u64),
}

struct PreparedParent {
    file: File,
    created: Vec<(File, CString, (u64, u64))>,
    keep: bool,
}

pub(super) struct TextPreview {
    pub text: String,
    pub fingerprint: String,
    pub truncated: bool,
}

impl Drop for PreparedParent {
    fn drop(&mut self) {
        if self.keep {
            return;
        }
        for (parent, name, (device, inode)) in self.created.iter().rev() {
            remove_empty_folder(parent, name, (*device, *inode));
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Directory,
    File,
}

pub(super) struct Entry {
    pub name: String,
    pub kind: Kind,
    pub bytes: u64,
}

pub(super) struct Walk {
    remaining: usize,
    pub truncated: bool,
}

impl Walk {
    // A snapshot copies all eligible files to the guest at once. Keep its
    // transfer limit independent from the larger paginated discovery scan.
    pub(super) fn for_snapshot() -> Self {
        Self {
            remaining: MAX_ENTRIES,
            truncated: false,
        }
    }
}

impl Default for Walk {
    fn default() -> Self {
        Self {
            // Traverse more entries than a single result page, including filtered paths.
            remaining: 8192,
            truncated: false,
        }
    }
}

impl Folder {
    pub fn open(path: &Path, home: &Path, protected: &[&Path]) -> Result<(Self, String)> {
        let selected = path
            .canonicalize()
            .map_err(|error| format!("Cannot open the selected folder: {error}"))?;
        let home = canonical_or_missing(home)?;
        if selected == home {
            return Err("Choose a specific working folder outside Straggler’s storage.".into());
        }
        for path in protected {
            let protected = canonical_or_missing(path)?;
            if selected.starts_with(&protected) || protected.starts_with(&selected) {
                return Err("Choose a specific working folder outside Straggler’s storage.".into());
            }
        }
        if selected
            .iter()
            .filter_map(|name| name.to_str())
            .any(protected_name)
        {
            return Err(
                "Choose a working folder outside protected credential and Git paths.".into(),
            );
        }
        let label = selected
            .file_name()
            .and_then(|name| name.to_str())
            .filter(|name| allowed_name(name))
            .ok_or("Choose a working folder with a supported name.")?
            .to_owned();
        let root = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(&selected)
            .map_err(|error| format!("Cannot open the selected folder: {error}"))?;
        let metadata = root.metadata().map_err(|error| error.to_string())?;
        Ok((
            Self {
                root,
                device: metadata.dev(),
                inode: metadata.ino(),
                path: selected,
            },
            label,
        ))
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn identity(&self) -> (u64, u64) {
        (self.device, self.inode)
    }

    fn directory(&self, path: &str) -> Result<File> {
        if path == "." {
            return self.root.try_clone().map_err(|error| error.to_string());
        }
        validate_path(path)?;
        #[cfg(target_os = "linux")]
        {
            let path = CString::new(path).map_err(|_| "The path contains an invalid character.")?;
            open_at(&self.root, &path, libc::O_RDONLY | libc::O_DIRECTORY)
                .map_err(|error| format!("Cannot open the folder: {error}"))
        }
        #[cfg(target_os = "macos")]
        {
            let mut directory = self.root.try_clone().map_err(|error| error.to_string())?;
            for component in path.split('/') {
                let component = CString::new(component)
                    .map_err(|_| "The path contains an invalid character.")?;
                directory = open_at(&directory, &component, libc::O_RDONLY | libc::O_DIRECTORY)
                    .map_err(|error| format!("Cannot open the folder: {error}"))?;
                if directory
                    .metadata()
                    .map_err(|error| error.to_string())?
                    .dev()
                    != self.device
                {
                    return Err("Choose a path on the linked folder’s filesystem.".into());
                }
            }
            Ok(directory)
        }
    }

    fn parent(&self, path: &str) -> Result<(File, CString)> {
        validate_path(path)?;
        let (parent, name) = path.rsplit_once('/').unwrap_or((".", path));
        let name = CString::new(name).map_err(|_| "The path contains an invalid character.")?;
        Ok((self.directory(parent)?, name))
    }

    pub fn entries(&self, path: &str, walk: &mut Walk) -> Result<Vec<Entry>> {
        let directory = self.directory(path)?;
        if path.split('/').count() == MAX_DEPTH {
            walk.truncated = true;
            return Ok(Vec::new());
        }
        // Open a separate description so directory enumeration never advances the root handle.
        let mut stream = DirectoryStream::open(&directory)?;
        let mut entries = Vec::new();
        while walk.remaining > 0 {
            let Some(name) = stream.next()? else {
                break;
            };
            walk.remaining -= 1;
            let Ok(text) = name.to_str() else { continue };
            if !allowed_name(text) {
                continue;
            }
            let Ok(metadata) = metadata_at(&directory, name) else {
                continue;
            };
            if file_device(&metadata) != self.device {
                continue;
            }
            let kind = match metadata.st_mode & libc::S_IFMT {
                libc::S_IFDIR => Kind::Directory,
                libc::S_IFREG if metadata.st_nlink == 1 => Kind::File,
                _ => continue,
            };
            entries.push(Entry {
                name: text.to_owned(),
                kind,
                bytes: metadata.st_size.max(0) as u64,
            });
        }
        walk.truncated |= walk.remaining == 0;
        entries.sort_unstable_by(|left, right| left.name.cmp(&right.name));
        Ok(entries)
    }

    pub fn read(&self, path: &str) -> Result<TextFile> {
        let (parent, name) = self.parent(path)?;
        self.read_at(&parent, &name, libc::O_RDONLY)
    }

    pub fn read_bytes(&self, path: &str, limit: u64) -> Result<FileBytes> {
        let (parent, name) = self.parent(path)?;
        self.read_bytes_at(&parent, &name, libc::O_RDONLY, limit)
    }

    pub fn kind(&self, path: &str) -> Result<Kind> {
        if path == "." {
            return Ok(Kind::Directory);
        }
        let (parent, name) = self.parent(path)?;
        let metadata = metadata_at(&parent, &name)
            .map_err(|error| format!("Cannot find this path: {error}"))?;
        if file_device(&metadata) == self.device {
            match metadata.st_mode & libc::S_IFMT {
                libc::S_IFDIR => return Ok(Kind::Directory),
                libc::S_IFREG if metadata.st_nlink == 1 => return Ok(Kind::File),
                _ => {}
            }
        }
        Err("Choose a regular file or folder without links on the linked filesystem.".into())
    }

    fn open_regular_at(
        &self,
        parent: &File,
        name: &CStr,
        mode: libc::c_int,
    ) -> Result<(File, Metadata)> {
        let observed =
            metadata_at(parent, name).map_err(|error| format!("Cannot find the file: {error}"))?;
        if observed.st_mode & libc::S_IFMT != libc::S_IFREG
            || observed.st_nlink != 1
            || file_device(&observed) != self.device
        {
            return Err("Choose a regular file without links on the linked filesystem.".into());
        }
        let file = open_at(parent, name, mode | libc::O_NONBLOCK)
            .map_err(|error| format!("Cannot open the file: {error}"))?;
        let metadata = file.metadata().map_err(|error| error.to_string())?;
        if !metadata.is_file()
            || metadata.nlink() != 1
            || metadata.dev() != self.device
            || metadata.ino() != observed.st_ino
        {
            return Err("The file changed while opening it. Try again.".into());
        }
        Ok((file, metadata))
    }

    fn read_at(&self, parent: &File, name: &CStr, mode: libc::c_int) -> Result<TextFile> {
        let input = self.read_bytes_at(parent, name, mode, MAX_FILE_BYTES as u64)?;
        let text = String::from_utf8(input.bytes)
            .ok()
            .filter(|text| !text.contains('\0'))
            .ok_or("This file is not UTF-8 text. File changes require UTF-8 text.")?;
        Ok(TextFile {
            text,
            version: input.version,
            parent_identity: input.parent_identity,
            file: input.file,
        })
    }

    fn read_bytes_at(
        &self,
        parent: &File,
        name: &CStr,
        mode: libc::c_int,
        limit: u64,
    ) -> Result<FileBytes> {
        let (file, metadata) = self.open_regular_at(parent, name, mode)?;
        if metadata.len() > limit {
            return Err(format!(
                "This file exceeds the {} MiB source size limit.",
                limit / (1024 * 1024)
            ));
        }
        let mut bytes = Vec::new();
        (&file)
            .take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| format!("Cannot read the file: {error}"))?;
        let after = file.metadata().map_err(|error| error.to_string())?;
        if bytes.len() as u64 > limit
            || bytes.len() as u64 != after.len()
            || metadata.modified().ok() != after.modified().ok()
            || metadata.ctime() != after.ctime()
            || metadata.ctime_nsec() != after.ctime_nsec()
            || after.nlink() != 1
        {
            return Err("The file changed while reading it. Try again.".into());
        }
        let hash = Sha256::digest(&bytes).into();
        Ok(FileBytes {
            bytes,
            version: version_of(&metadata, hash),
            parent_identity: identity_of(parent)?,
            file,
        })
    }

    pub fn text_preview(&self, path: &str, limit: usize) -> Result<Option<TextPreview>> {
        let (parent, name) = self.parent(path)?;
        if metadata_at(&parent, &name).is_err_and(|error| error.kind() == io::ErrorKind::NotFound) {
            return Ok(None);
        }
        let (file, metadata) = self.open_regular_at(&parent, &name, libc::O_RDONLY)?;
        let mut bytes = Vec::new();
        (&file)
            .take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(write_error)?;
        let after = file.metadata().map_err(write_error)?;
        if after.nlink() != 1
            || after.ctime() != metadata.ctime()
            || after.ctime_nsec() != metadata.ctime_nsec()
            || after.len() != metadata.len()
            || bytes.len() as u64 != metadata.len().min(limit as u64 + 1)
        {
            return Err("The instructions file changed while reading it.".into());
        }
        let truncated = bytes.len() > limit;
        bytes.truncate(limit);
        if let Err(error) = std::str::from_utf8(&bytes) {
            if truncated && error.error_len().is_none() {
                bytes.truncate(error.valid_up_to());
            } else {
                return Err("The instructions file must contain UTF-8 text.".into());
            }
        }
        if bytes.contains(&0) {
            return Err("The instructions file must contain UTF-8 text.".into());
        }
        let mut hash = Sha256::new();
        hash.update(&bytes);
        if truncated {
            // Metadata also invalidates a confirmation when the unread suffix changes.
            for value in [
                after.len(),
                after.ino(),
                after.ctime() as u64,
                after.ctime_nsec() as u64,
            ] {
                hash.update(value.to_le_bytes());
            }
        }
        Ok(Some(TextPreview {
            text: String::from_utf8(bytes).unwrap(),
            fingerprint: format!("{:x}", hash.finalize()),
            truncated,
        }))
    }

    pub fn plan_parent(&self, path: &str) -> Result<ParentPlan> {
        validate_path(path)?;
        let (parent, _) = path.rsplit_once('/').unwrap_or((".", path));
        let mut directory = self.root.try_clone().map_err(write_error)?;
        let mut anchor = ".".to_owned();
        let mut missing: Vec<String> = Vec::new();
        if parent != "." {
            for component in parent.split('/') {
                let path = join_relative(missing.last().unwrap_or(&anchor), component);
                if missing.is_empty() {
                    let name = CString::new(component).unwrap();
                    match open_at(&directory, &name, libc::O_RDONLY | libc::O_DIRECTORY) {
                        Ok(child) if identity_of(&child)?.0 == self.device => {
                            directory = child;
                            anchor = path;
                            continue;
                        }
                        Ok(_) => {
                            return Err("Choose a path on the linked folder’s filesystem.".into())
                        }
                        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                        Err(error) => {
                            return Err(format!("Cannot open the file’s folder: {error}"))
                        }
                    }
                }
                missing.push(path);
            }
        }
        Ok(ParentPlan {
            anchor,
            identity: identity_of(&directory)?,
            missing,
        })
    }

    pub fn reconcile_parent(
        &self,
        path: &str,
        expected: &ParentPlan,
        created: impl Iterator<Item = CreatedFolder>,
    ) -> Result<ParentPlan> {
        let current = self.plan_parent(path)?;
        if current == *expected {
            return Ok(current);
        }
        let created: Vec<_> = created.collect();
        let added = expected.missing.len().saturating_sub(current.missing.len());
        if added == 0
            || !expected.missing.ends_with(&current.missing)
            || identity_of(&self.directory(&expected.anchor)?)? != expected.identity
            || !expected.missing[..added].iter().all(|directory| {
                self.directory(directory)
                    .and_then(|directory| identity_of(&directory))
                    .is_ok_and(|identity| {
                        created
                            .iter()
                            .any(|entry| entry.path == *directory && entry.identity == identity)
                    })
            })
        {
            return Err("The file’s folder changed. Request a new change.".into());
        }
        Ok(current)
    }

    pub fn created_folders(&self, plan: &ParentPlan) -> Result<Vec<CreatedFolder>> {
        plan.missing
            .iter()
            .map(|path| {
                Ok(CreatedFolder {
                    path: path.clone(),
                    identity: identity_of(&self.directory(path)?)?,
                })
            })
            .collect()
    }

    pub fn remove_created_folders(&self, created: &[CreatedFolder]) {
        for directory in created.iter().rev() {
            if let Ok((parent, name)) = self.parent(&directory.path) {
                remove_empty_folder(&parent, &name, directory.identity);
            }
        }
    }

    fn prepare_parent(&self, path: &str, plan: &ParentPlan) -> Result<(PreparedParent, CString)> {
        if &self.plan_parent(path)? != plan {
            return Err("The file’s folder changed. Request a new change.".into());
        }
        let directory = self.directory(&plan.anchor)?;
        if identity_of(&directory)? != plan.identity {
            return Err("The file’s folder changed. Request a new change.".into());
        }
        let mut prepared = PreparedParent {
            file: directory,
            created: Vec::new(),
            keep: false,
        };
        for path in &plan.missing {
            let component = path.rsplit('/').next().unwrap();
            let name = CString::new(component).unwrap();
            let (opened, identity) = create_planned_folder(&prepared.file, &name)?;
            let parent = std::mem::replace(&mut prepared.file, opened);
            prepared.created.push((parent, name, identity));
        }
        let name = CString::new(path.rsplit('/').next().unwrap()).unwrap();
        Ok((prepared, name))
    }

    pub(super) fn verified_parent(&self, path: &str, plan: &ParentPlan) -> Result<(File, CString)> {
        if !plan.missing.is_empty() || &self.plan_parent(path)? != plan {
            return Err("The file’s folder changed. Request a new change.".into());
        }
        let (parent, name) = self.parent(path)?;
        if identity_of(&parent)? != plan.identity {
            return Err("The file’s folder changed. Request a new change.".into());
        }
        Ok((parent, name))
    }

    pub fn snapshot(&self, path: &str) -> Result<Option<Snapshot>> {
        let plan = self.plan_parent(path)?;
        if !plan.missing.is_empty() {
            return Ok(None);
        }
        let (parent, name) = self.verified_parent(path, &plan)?;
        match metadata_at(&parent, &name) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(format!("Cannot check this file: {error}")),
            Ok(_) => self.snapshot_at(&parent, &name).map(Some),
        }
    }

    pub(super) fn snapshot_at(&self, parent: &File, name: &CStr) -> Result<Snapshot> {
        let entry = metadata_at(parent, name).map_err(write_error)?;
        if entry.st_mode & libc::S_IFMT == libc::S_IFDIR {
            let directory =
                open_at(parent, name, libc::O_RDONLY | libc::O_DIRECTORY).map_err(write_error)?;
            let metadata = directory.metadata().map_err(write_error)?;
            if metadata.dev() != self.device || metadata.ino() != entry.st_ino {
                return Err("The folder changed while opening it.".into());
            }
            let mut stream = DirectoryStream::open(&directory)?;
            while let Some(entry) = stream.next()? {
                if entry != c"." && entry != c".." {
                    return Err("Only empty folders can be deleted.".into());
                }
            }
            Ok(Snapshot {
                version: version_of(&metadata, Sha256::digest([]).into()),
                text: None,
            })
        } else {
            let file = self.read_at(parent, name, libc::O_RDONLY)?;
            Ok(Snapshot {
                version: file.version,
                text: Some(file.text),
            })
        }
    }

    #[cfg(test)]
    pub fn write(&self, path: &str, content: &str, version: Option<&Version>) -> Result<()> {
        let plan = self.plan_parent(path)?;
        self.write_planned(path, content, version, &plan, |_| Ok(()))
            .map(|_| ())
    }

    pub fn write_planned(
        &self,
        path: &str,
        content: &str,
        version: Option<&Version>,
        plan: &ParentPlan,
        before_publish: impl FnOnce(&Version) -> Result<()>,
    ) -> Result<Version> {
        validate_content(content)?;
        let (mut prepared, name) = self.prepare_parent(path, plan)?;
        let parent = &prepared.file;
        let stage_name = CString::new(format!(".straggler-edit-{}", Uuid::new_v4())).unwrap();
        let mut stage = Stage::create(parent, stage_name)?;
        stage
            .file
            .write_all(content.as_bytes())
            .map_err(write_error)?;
        if let Some(version) = version {
            let metadata = stage.file.metadata().map_err(write_error)?;
            if metadata.uid() != version.uid
                || metadata.gid() != version.gid
                || version.mode & 0o7000 != 0
            {
                return Err("Cannot safely preserve the file’s ownership and permissions.".into());
            }
            stage
                .file
                .set_permissions(std::fs::Permissions::from_mode(version.mode & 0o777))
                .map_err(write_error)?;
        }
        stage.file.sync_all().map_err(write_error)?;
        // Reopen the parent from the granted root before publication. This also detects
        // a replaced parent while the review was open or while the staged bytes were written.
        self.recheck_parent(path, parent)?;
        stage.verify()?;
        let after = if let Some(version) = version {
            let current = self.read_at(parent, &name, libc::O_RDWR).map_err(|error| {
                format!("Cannot verify the original. Request a new proposal. {error}")
            })?;
            if &current.version != version {
                return Err("The file changed. Request a new proposal.".into());
            }
            preserve_edit_metadata(&current.file, &stage.file)?;
            stage.file.sync_all().map_err(write_error)?;
            stage.verify()?;
            let after = version_of(
                &stage.file.metadata().map_err(write_error)?,
                Sha256::digest(content).into(),
            );
            before_publish(&after)?;
            self.recheck_parent(path, parent)?;
            stage.verify()?;
            self.exchange_edit(&stage, &name, version, content)?;
            after
        } else {
            let after = version_of(
                &stage.file.metadata().map_err(write_error)?,
                Sha256::digest(content).into(),
            );
            before_publish(&after)?;
            self.recheck_parent(path, parent)?;
            stage.verify()?;
            rename(parent, &stage.name, &name, Rename::Create).map_err(|error| {
                if error.kind() == io::ErrorKind::AlreadyExists {
                    "A file already exists at this path. Request a new proposal.".into()
                } else {
                    write_error(error)
                }
            })?;
            after
        };
        drop(stage);
        prepared.keep = true;
        Ok(after)
    }

    fn recheck_parent(&self, path: &str, expected: &File) -> Result<()> {
        let (current, _) = self.parent(path)?;
        if identity_of(&current)? != identity_of(expected)? {
            return Err("The file’s folder changed. Request a new change.".into());
        }
        Ok(())
    }

    pub fn move_planned(
        &self,
        from: (&str, &ParentPlan),
        to: (&str, &ParentPlan),
        version: &Version,
        before_publish: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        let (source, source_name) = self.verified_parent(from.0, from.1)?;
        let (mut target, target_name) = self.prepare_parent(to.0, to.1)?;
        ensure_absent(&target.file, &target_name)?;
        before_publish()?;
        self.recheck_parent(from.0, &source)?;
        self.recheck_parent(to.0, &target.file)?;
        self.transfer_verified(
            (&source, &source_name),
            (&target.file, &target_name),
            version,
        )?;
        target.keep = true;
        Ok(())
    }

    pub(super) fn transfer_verified(
        &self,
        source: (&File, &CStr),
        target: (&File, &CStr),
        version: &Version,
    ) -> Result<()> {
        if self.snapshot_at(source.0, source.1)?.version != *version {
            return Err("The file changed. Request a new change.".into());
        }
        rename_between(source, target, Rename::Create).map_err(|error| {
            if error.kind() == io::ErrorKind::AlreadyExists {
                "The destination already exists. The original was kept.".into()
            } else if error.raw_os_error() == Some(libc::EXDEV) {
                "Cannot move this file to a different filesystem.".into()
            } else {
                format!("Cannot move this file: {error}")
            }
        })?;
        if self
            .snapshot_at(target.0, target.1)
            .is_ok_and(|entry| entry.version == *version)
        {
            return Ok(());
        }
        if rename_between(target, source, Rename::Create).is_ok() {
            return Err(
                "The source changed during the move. The item was returned to its original path."
                    .into(),
            );
        }
        Err("The source changed during the move and could not be returned. Check the source and destination.".into())
    }

    pub(super) fn verify_root_path(&self) -> Result<()> {
        let metadata = self.path.symlink_metadata().map_err(write_error)?;
        if !metadata.is_dir() || (metadata.dev(), metadata.ino()) != self.identity() {
            return Err("The linked folder moved. Link it again before using Trash.".into());
        }
        Ok(())
    }

    fn exchange_edit(
        &self,
        stage: &Stage<'_>,
        name: &CStr,
        version: &Version,
        content: &str,
    ) -> Result<()> {
        let parent = stage.parent;
        // Keep the displaced inode until its version is verified. Another editor can
        // replace the target between the preflight check and the atomic publication.
        rename(parent, &stage.name, name, Rename::Exchange).map_err(write_error)?;
        if self
            .read_at(parent, &stage.name, libc::O_RDONLY)
            .is_ok_and(|displaced| {
                &displaced.version == version && verifiable_edit_metadata(&displaced.file)
            })
        {
            return remove_checked(parent, &stage.name, version.device, version.inode).map_err(
                |error| {
                    format!(
                        "The edit was applied. The previous file is still beside it as {}: {error}",
                        stage.name.to_string_lossy()
                    )
                },
            );
        }
        let staged = stage.file.metadata().ok();
        let target_unchanged = self
            .read_at(parent, name, libc::O_RDONLY)
            .is_ok_and(|target| {
                staged.is_some_and(|staged| {
                    staged.ino() == target.version.inode
                        && staged.dev() == target.version.device
                        && target.text == content
                })
            });
        if target_unchanged && rename(parent, &stage.name, name, Rename::Exchange).is_ok() {
            return Err("The file changed during Apply. Its prior contents were restored. Request a new proposal.".into());
        }
        // Stage only removes its own inode, so a failed rollback leaves the displaced
        // file available for recovery.
        Err(format!("The file changed during Apply. Check the target and its displaced version at {} in the same folder.",
            stage.name.to_string_lossy()))
    }
}

fn create_planned_folder(parent: &File, name: &CStr) -> Result<(File, (u64, u64))> {
    let staging = CString::new(format!(".straggler-edit-{}", Uuid::new_v4())).unwrap();
    check(unsafe { libc::mkdirat(parent.as_raw_fd(), staging.as_ptr(), 0o755) })
        .map_err(|error| format!("Cannot create the planned folder: {error}"))?;
    let entry = metadata_at(parent, &staging).map_err(write_error)?;
    let identity = (file_device(&entry), entry.st_ino);
    let result = (|| {
        let directory =
            open_at(parent, &staging, libc::O_RDONLY | libc::O_DIRECTORY).map_err(write_error)?;
        if identity_of(&directory)? != identity {
            return Err("A planned folder changed while it was being created.".into());
        }
        rename(parent, &staging, name, Rename::Create).map_err(write_error)?;
        Ok((directory, identity))
    })();
    if result.is_err() {
        remove_empty_folder(parent, &staging, identity);
    }
    result
}

fn remove_empty_folder(parent: &File, name: &CStr, identity: (u64, u64)) {
    if metadata_at(parent, name).is_ok_and(|entry| {
        (file_device(&entry), entry.st_ino) == identity
            && entry.st_mode & libc::S_IFMT == libc::S_IFDIR
    }) {
        // Remove only an owned directory that is still empty.
        unsafe { libc::unlinkat(parent.as_raw_fd(), name.as_ptr(), libc::AT_REMOVEDIR) };
    }
}

fn version_of(metadata: &Metadata, hash: [u8; 32]) -> Version {
    Version {
        device: metadata.dev(),
        inode: metadata.ino(),
        mode: metadata.mode(),
        uid: metadata.uid(),
        gid: metadata.gid(),
        hash,
    }
}

fn identity_of(file: &File) -> Result<(u64, u64)> {
    let metadata = file.metadata().map_err(write_error)?;
    Ok((metadata.dev(), metadata.ino()))
}

pub(super) fn join_relative(parent: &str, component: &str) -> String {
    if parent == "." {
        component.into()
    } else {
        format!("{parent}/{component}")
    }
}

fn canonical_or_missing(path: &Path) -> Result<PathBuf> {
    match path.canonicalize() {
        Ok(path) => Ok(path),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(path.to_owned()),
        Err(error) => Err(format!("Cannot verify protected folders: {error}")),
    }
}

#[cfg(target_os = "linux")]
fn verifiable_edit_metadata(file: &File) -> bool {
    let length = unsafe { libc::flistxattr(file.as_raw_fd(), std::ptr::null_mut(), 0) };
    length == 0 || (length < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Unsupported)
}

#[cfg(target_os = "macos")]
fn verifiable_edit_metadata(_file: &File) -> bool {
    true
}

#[cfg(target_os = "linux")]
fn preserve_edit_metadata(original: &File, staged: &File) -> Result<()> {
    if !verifiable_edit_metadata(original) || !verifiable_edit_metadata(staged) {
        return Err("This file requires extended metadata or access permissions that cannot be preserved safely.".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn preserve_edit_metadata(original: &File, staged: &File) -> Result<()> {
    // Copy access controls and attributes with Apple's descriptor-based file API.
    check(unsafe {
        libc::fcopyfile(
            original.as_raw_fd(),
            staged.as_raw_fd(),
            std::ptr::null_mut(),
            libc::COPYFILE_ACL | libc::COPYFILE_XATTR,
        )
    })
    .map_err(|error| {
        format!("Cannot preserve the file’s access permissions and attributes: {error}")
    })
}

pub(super) fn validate_content(content: &str) -> Result<()> {
    if content.len() > MAX_FILE_BYTES || content.contains('\0') {
        return Err("The result must be UTF-8 text within 1 MiB.".into());
    }
    Ok(())
}

pub(super) fn validate_path(path: &str) -> Result<()> {
    if path.len() > 1024 {
        return Err("Use a shorter path relative to the linked folder.".into());
    }
    if path.split('/').count() > MAX_DEPTH {
        return Err("The path exceeds the supported folder depth.".into());
    }
    if !path.split('/').all(allowed_name) {
        return Err("Use an allowed file or folder path relative to the linked folder.".into());
    }
    Ok(())
}

pub(super) fn allowed_name(name: &str) -> bool {
    valid_component(name) && !protected_name(name)
}

pub(super) fn valid_component(name: &str) -> bool {
    !matches!(name, "" | "." | "..")
        && !name.chars().any(|c| {
            c.is_control()
                || matches!(c, '/' | '\\' | '\u{061c}' | '\u{200e}' | '\u{200f}'
                    | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

fn protected_name(name: &str) -> bool {
    // Include the Unicode folds to ASCII used by case-insensitive filesystems.
    let name: String = name
        .chars()
        .flat_map(char::to_lowercase)
        .map(|character| {
            if character == '\u{017f}' {
                's'
            } else {
                character
            }
        })
        .collect();
    matches!(
        name.as_str(),
        ".git" | ".env" | ".ssh" | ".gnupg" | ".aws" | ".netrc" | ".npmrc" | ".pypirc"
    ) || name.starts_with(".env.")
        || name.starts_with(".straggler-edit-")
        || matches!(
            name.strip_suffix(".pub").unwrap_or(&name),
            "id_rsa" | "id_dsa" | "id_ecdsa" | "id_ed25519" | "id_ecdsa_sk" | "id_ed25519_sk"
        )
        || [".key", ".pem", ".p12", ".pfx"]
            .iter()
            .any(|suffix| name.ends_with(suffix))
}

fn file_device(metadata: &libc::stat) -> u64 {
    #[cfg(target_os = "linux")]
    {
        metadata.st_dev
    }
    #[cfg(target_os = "macos")]
    {
        metadata.st_dev as u64
    }
}

pub(super) fn open_at(parent: &File, name: &CStr, flags: libc::c_int) -> io::Result<File> {
    let flags = flags | libc::O_CLOEXEC | libc::O_NOFOLLOW;
    #[cfg(target_os = "linux")]
    let fd = {
        // The supported Ubuntu kernels can enforce the directory and mount boundary during lookup.
        let mut how: libc::open_how = unsafe { std::mem::zeroed() };
        how.flags = flags as u64;
        how.resolve = libc::RESOLVE_BENEATH | libc::RESOLVE_NO_XDEV | libc::RESOLVE_NO_SYMLINKS;
        unsafe {
            libc::syscall(
                libc::SYS_openat2,
                parent.as_raw_fd(),
                name.as_ptr(),
                &how,
                std::mem::size_of_val(&how),
            ) as libc::c_int
        }
    };
    #[cfg(target_os = "macos")]
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    check(fd)?;
    Ok(unsafe { File::from_raw_fd(fd) })
}

pub(super) fn metadata_at(parent: &File, name: &CStr) -> io::Result<libc::stat> {
    let mut stat = std::mem::MaybeUninit::uninit();
    check(unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            stat.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    })?;
    Ok(unsafe { stat.assume_init() })
}

fn ensure_absent(parent: &File, name: &CStr) -> Result<()> {
    match metadata_at(parent, name) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Ok(_) => Err("A file already exists at the destination.".into()),
        Err(error) => Err(format!("Cannot check for an existing file: {error}")),
    }
}

fn check(result: libc::c_int) -> io::Result<()> {
    if result < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

enum Rename {
    Create,
    Exchange,
}

fn rename(parent: &File, source: &CStr, target: &CStr, operation: Rename) -> io::Result<()> {
    rename_between((parent, source), (parent, target), operation)
}

fn rename_between(
    (source, from): (&File, &CStr),
    (target, to): (&File, &CStr),
    operation: Rename,
) -> io::Result<()> {
    let source_fd = source.as_raw_fd();
    let target_fd = target.as_raw_fd();
    #[cfg(target_os = "linux")]
    let result = unsafe {
        let flag = match operation {
            Rename::Create => libc::RENAME_NOREPLACE,
            Rename::Exchange => libc::RENAME_EXCHANGE,
        };
        libc::renameat2(source_fd, from.as_ptr(), target_fd, to.as_ptr(), flag)
    };
    #[cfg(target_os = "macos")]
    let result = unsafe {
        let flag = match operation {
            Rename::Create => libc::RENAME_EXCL,
            Rename::Exchange => libc::RENAME_SWAP,
        };
        libc::renameatx_np(source_fd, from.as_ptr(), target_fd, to.as_ptr(), flag)
    };
    check(result)
}

fn remove_checked(
    parent: &File,
    name: &CStr,
    expected_device: u64,
    expected_inode: u64,
) -> io::Result<()> {
    let actual = metadata_at(parent, name)?;
    if actual.st_ino != expected_inode || file_device(&actual) != expected_device {
        return Err(io::Error::other("The file changed before cleanup."));
    }
    check(unsafe { libc::unlinkat(parent.as_raw_fd(), name.as_ptr(), 0) })
}

fn write_error(error: io::Error) -> String {
    format!("Cannot save the proposed file: {error}")
}

struct Stage<'a> {
    parent: &'a File,
    file: File,
    name: CString,
}

impl<'a> Stage<'a> {
    fn create(parent: &'a File, name: CString) -> Result<Self> {
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                name.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_CLOEXEC | libc::O_NOFOLLOW,
                0o600,
            )
        };
        check(fd).map_err(write_error)?;
        Ok(Self {
            parent,
            file: unsafe { File::from_raw_fd(fd) },
            name,
        })
    }

    fn verify(&self) -> Result<()> {
        let actual = metadata_at(self.parent, &self.name).map_err(write_error)?;
        let expected = self.file.metadata().map_err(write_error)?;
        if actual.st_ino != expected.ino()
            || file_device(&actual) != expected.dev()
            || actual.st_nlink != 1
        {
            return Err("The staged edit changed before it could be saved.".into());
        }
        Ok(())
    }
}

impl Drop for Stage<'_> {
    fn drop(&mut self) {
        if let Ok(expected) = self.file.metadata() {
            let _ = remove_checked(self.parent, &self.name, expected.dev(), expected.ino());
        }
    }
}

pub(super) struct DirectoryStream(*mut libc::DIR);

impl DirectoryStream {
    pub(super) fn open(directory: &File) -> Result<Self> {
        // Use a separate open description so scanning never advances a grant handle.
        let scan = open_at(directory, c".", libc::O_RDONLY | libc::O_DIRECTORY)
            .map_err(|error| format!("Cannot list this folder: {error}"))?;
        let stream = unsafe { libc::fdopendir(scan.as_raw_fd()) };
        if stream.is_null() {
            return Err(format!(
                "Cannot list this folder: {}",
                io::Error::last_os_error()
            ));
        }
        // fdopendir takes ownership only on success.
        std::mem::forget(scan);
        Ok(Self(stream))
    }

    pub(super) fn next(&mut self) -> Result<Option<&CStr>> {
        // POSIX distinguishes EOF from an error through errno.
        #[cfg(target_os = "linux")]
        let errno = unsafe { libc::__errno_location() };
        #[cfg(target_os = "macos")]
        let errno = unsafe { libc::__error() };
        unsafe { *errno = 0 };
        let entry = unsafe { libc::readdir(self.0) };
        if !entry.is_null() {
            return Ok(Some(unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) }));
        }
        let error = unsafe { *errno };
        if error == 0 {
            Ok(None)
        } else {
            Err(format!(
                "Cannot finish listing this folder: {}",
                io::Error::from_raw_os_error(error)
            ))
        }
    }
}

impl Drop for DirectoryStream {
    fn drop(&mut self) {
        unsafe { libc::closedir(self.0) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn paths_and_links_stay_inside_the_picked_folder() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("workspace");
        let data = fixture.path().join("app-data");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&data).unwrap();
        fs::write(data.join("note.txt"), "outside").unwrap();
        fs::write(root.join("note.txt"), "caffè").unwrap();
        fs::write(root.join(".env"), "hidden").unwrap();
        fs::write(root.join("certificate.pem"), "key material").unwrap();
        fs::write(root.join("binary.dat"), b"a\0b").unwrap();
        symlink(&data, root.join("outside")).unwrap();
        symlink(data.join("note.txt"), root.join("linked.txt")).unwrap();
        fs::hard_link(data.join("note.txt"), root.join("hard.txt")).unwrap();
        let fifo = CString::new(root.join("fifo").as_os_str().as_encoded_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        assert!(Folder::open(fixture.path(), fixture.path(), &[&data]).is_err());
        assert!(Folder::open(&data, fixture.path(), &[&data]).is_err());
        let (folder, _) = Folder::open(&root, fixture.path(), &[&data]).unwrap();
        assert_eq!(folder.read("note.txt").unwrap().text, "caffè");
        for path in [
            "../app-data/note.txt",
            "/etc/passwd",
            "./note.txt",
            "outside/note.txt",
            "linked.txt",
            "hard.txt",
            ".env",
            "certificate.pem",
            "binary.dat",
            "fifo",
        ] {
            assert!(folder.read(path).is_err(), "{path}");
        }
        let entries = folder.entries(".", &mut Walk::default()).unwrap();
        let names: Vec<_> = entries.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, ["binary.dat", "note.txt"]);
        assert!(folder.write("outside/new.txt", "outside", None).is_err());
        assert!(!data.join("new.txt").exists());
    }

    #[test]
    fn publication_preserves_modes_and_refuses_conflicts_without_leaving_staged_files() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("workspace");
        let data = fixture.path().join("app-data");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&data).unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[&data]).unwrap();
        folder.write("note.txt", "first", None).unwrap();
        assert!(folder.write("note.txt", "collision", None).is_err());
        let file = root.join("note.txt");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
        let version = folder.read("note.txt").unwrap().version;
        fs::write(&file, "second").unwrap();
        assert!(folder.write("note.txt", "stale", Some(&version)).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "second");
        let version = folder.read("note.txt").unwrap().version;
        folder.write("note.txt", "new", Some(&version)).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "new");
        assert_eq!(fs::metadata(&file).unwrap().mode() & 0o777, 0o640);
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
        #[cfg(target_os = "linux")]
        {
            let handle = File::open(&file).unwrap();
            let value = b"keep";
            let status = unsafe {
                libc::fsetxattr(
                    handle.as_raw_fd(),
                    c"user.straggler_fixture".as_ptr(),
                    value.as_ptr().cast(),
                    value.len(),
                    0,
                )
            };
            if status < 0 {
                assert_eq!(
                    io::Error::last_os_error().kind(),
                    io::ErrorKind::Unsupported
                );
            } else {
                let version = folder.read("note.txt").unwrap().version;
                let error = folder
                    .write("note.txt", "lose attributes", Some(&version))
                    .unwrap_err();
                assert!(error.contains("extended metadata"));
                assert_eq!(fs::read_to_string(&file).unwrap(), "new");
            }
        }
    }

    #[test]
    fn an_edit_between_preflight_and_publication_is_restored() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("workspace");
        fs::create_dir(&root).unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[]).unwrap();
        let target = root.join("note.txt");
        fs::write(&target, "reviewed original").unwrap();
        let original = folder.read("note.txt").unwrap().version;
        let (parent, name) = folder.parent("note.txt").unwrap();
        let mut stage = Stage::create(&parent, CString::new(".stage").unwrap()).unwrap();
        stage.file.write_all(b"approved change").unwrap();
        fs::write(&target, "late external edit").unwrap();
        assert!(folder
            .exchange_edit(&stage, &name, &original, "approved change")
            .unwrap_err()
            .contains("restored"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "late external edit");
        drop(stage);
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
    }
    #[test]
    fn hidden_paths_are_allowed_except_for_protected_components() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("workspace");
        fs::create_dir(&root).unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[]).unwrap();
        for path in [
            ".github/workflows/ci.yml",
            "docs/.editorconfig",
            "id_utils.ts",
            "src/id_generator.py",
            "id_map.json",
            "ids.txt",
            "rapid_test.rs",
        ] {
            let file = root.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "allowed fixture").unwrap();
            assert_eq!(folder.read(path).unwrap().text, "allowed fixture");
        }
        for path in [
            ".env",
            ".ENV",
            "docs/.env.local",
            "docs/.EnV.local",
            ".ssh/config",
            "docs/.SSH/config",
            "docs/.ſsh/config",
            ".git/config",
            "docs/.GiT/config",
            ".gnupg/fixture",
            "docs/.AWS/credentials",
            "docs/.NeTrC",
            ".npmrc",
            ".PyPiRc",
            "id_rsa",
            "docs/ID_Ed25519",
            "id_ed25519.pub",
            ".ssh/id_ecdsa_sk",
            "ID_DSA.PUB",
            "id_ecdsa",
            "id_ecdsa_sk.pub",
            "id_ed25519_sk",
            "docs/test.PEM",
            "docs/test.KEY",
            "docs/test.Key",
            "docs/test.P12",
            "docs/test.PfX",
        ] {
            let file = root.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "credential fixture").unwrap();
            assert!(folder.read(path).is_err(), "{path}");
            assert!(folder.kind(path).is_err(), "{path}");
        }
        let nested = root.join("docs/.SSH/linked-root");
        fs::create_dir(&nested).unwrap();
        assert!(Folder::open(&nested, fixture.path(), &[]).is_err());
        for path in [
            "../workspace/.github",
            "docs/\u{200f}hidden",
            "docs/bad\nname",
        ] {
            assert!(folder.kind(path).is_err(), "{path}");
        }
    }

    #[test]
    fn planned_changes_refuse_a_replaced_parent_and_moves_never_overwrite_a_late_destination() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().join("workspace");
        fs::create_dir_all(root.join("folder")).unwrap();
        fs::write(root.join("folder/file.txt"), "original").unwrap();
        let (folder, _) = Folder::open(&root, fixture.path(), &[]).unwrap();
        let path = "folder/file.txt";
        let version = folder.read(path).unwrap().version;
        let expected = folder.plan_parent(path).unwrap();
        fs::rename(root.join("folder"), root.join("displaced")).unwrap();
        fs::create_dir(root.join("folder")).unwrap();
        fs::rename(root.join("displaced/file.txt"), root.join(path)).unwrap();
        assert!(folder
            .write_planned(path, "wrong folder", Some(&version), &expected, |_| Ok(()))
            .is_err());
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "original");

        let source = folder.plan_parent(path).unwrap();
        let destination = folder.plan_parent("destination.txt").unwrap();
        let error = folder
            .move_planned(
                (path, &source),
                ("destination.txt", &destination),
                &version,
                || {
                    fs::write(root.join("destination.txt"), "external")
                        .map_err(|error| error.to_string())
                },
            )
            .unwrap_err();
        assert!(error.contains("destination already exists"));
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "original");
        assert_eq!(
            fs::read_to_string(root.join("destination.txt")).unwrap(),
            "external"
        );
    }
}
