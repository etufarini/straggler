use super::{
    super::folder::{Folder, ParentPlan, Version},
    Location,
};
use crate::Result;
use std::{
    ffi::{CString, OsStr},
    fs::{File, OpenOptions},
    io,
    os::unix::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};
use uuid::Uuid;

const FINDER_RESTORE: &str =
    "macOS doesn't let Straggler restore items from the Trash. Use Put Back in Finder.";

type TrashItem = fn(&Path, bool, &dyn Fn() -> Result<()>) -> Result<Option<PathBuf>>;

#[derive(Clone)]
pub(in super::super) struct MacTrash {
    legacy_directory: PathBuf,
    trash_item: TrashItem,
    open_directory: fn(&Path) -> io::Result<File>,
}

impl MacTrash {
    #[cfg(target_os = "macos")]
    pub fn system(home: &Path) -> Self {
        Self::new(home, trash_item, open_directory)
    }

    pub fn new(
        home: &Path,
        trash_item: TrashItem,
        open_directory: fn(&Path) -> io::Result<File>,
    ) -> Self {
        Self {
            legacy_directory: home.join(".Trash"),
            trash_item,
            open_directory,
        }
    }

    pub fn put(
        &self,
        folder: &Folder,
        path: &str,
        plan: &ParentPlan,
        version: &Version,
        before_publish: impl FnOnce() -> Result<()>,
    ) -> Result<Option<Location>> {
        folder.verify_root_path()?;
        let (source, name) = folder.verified_parent(path, plan)?;
        let original = folder.snapshot_at(&source, &name)?;
        if original.version != *version {
            return Err("The file changed. Request a new change.".into());
        }
        let is_directory = original.text.is_none();
        let source_path = folder.path().join(path);
        before_publish()?;
        let verify = || folder.verify_trash_source(path, plan, version);
        let location = (self.trash_item)(&source_path, is_directory, &verify)?;
        Ok(location.and_then(|path| {
            let location = Location::Path(path.as_os_str().as_bytes().to_vec());
            location.validate().ok().map(|()| location)
        }))
    }

    pub fn restore(
        &self,
        folder: &Folder,
        path: &str,
        plan: &ParentPlan,
        version: &Version,
        id: Uuid,
        location: Option<&Location>,
    ) -> Result<()> {
        folder.verify_root_path()?;
        let (target, name) = folder.verified_parent(path, plan)?;
        let legacy = location.is_none();
        let source = match location {
            Some(Location::Path(bytes)) => PathBuf::from(OsStr::from_bytes(bytes)),
            Some(Location::AwaitingPath) => {
                return Err("The Trash location wasn't recorded. Use Put Back in Finder.".into());
            }
            None => self.legacy_directory.join(id.to_string()),
        };

        // Open only the recorded parent and use descriptor-relative, no-clobber
        // restoration. This also keeps pre-update UUID entries restorable.
        let (directory, item) = source
            .parent()
            .zip(source.file_name())
            .ok_or("The saved Trash location is invalid.")?;
        let origin = (self.open_directory)(directory).map_err(restore_error)?;
        if legacy {
            let metadata = origin.metadata().map_err(restore_error)?;
            if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & 0o077 != 0 {
                return Err(
                    "The legacy Trash directory permissions are unsafe. Use Put Back in Finder."
                        .into(),
                );
            }
        }
        let item =
            CString::new(item.as_bytes()).map_err(|_| "The saved Trash location is invalid.")?;
        folder
            .verify_trash_identity(&origin, &item, version)
            .and_then(|()| folder.transfer_verified((&origin, &item), (&target, &name), version))
            .map_err(|error| {
                format!("Cannot restore the item from Trash. {error} If macOS blocks access, use Put Back in Finder.")
            })
    }
}

pub(in super::super) fn open_directory(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_CLOEXEC | libc::O_NOFOLLOW)
        .open(path)
}

fn restore_error(error: io::Error) -> String {
    if error.kind() == io::ErrorKind::PermissionDenied {
        return FINDER_RESTORE.into();
    }
    format!("Cannot open the item’s Trash folder: {error}. Look for the item in Finder.")
}

#[cfg(target_os = "macos")]
fn trash_item(
    path: &Path,
    is_directory: bool,
    verify: &dyn Fn() -> Result<()>,
) -> Result<Option<PathBuf>> {
    use objc2::rc::autoreleasepool;
    use objc2_foundation::{NSFileManager, NSURL};
    use std::{ffi::CStr, ptr::NonNull};

    autoreleasepool(|_| {
        let path =
            CString::new(path.as_os_str().as_bytes()).map_err(|_| "The file path is invalid.")?;
        // NSURL copies the NUL-terminated filesystem representation.
        let url = unsafe {
            NSURL::fileURLWithFileSystemRepresentation_isDirectory_relativeToURL(
                NonNull::new(path.as_ptr().cast_mut()).unwrap(),
                is_directory,
                None,
            )
        };
        let manager = NSFileManager::defaultManager();
        let mut result = None;
        verify()?;
        if let Err(error) = manager.trashItemAtURL_resultingItemURL_error(&url, Some(&mut result)) {
            let message = if cfg!(feature = "app-store") {
                "System Trash is unavailable in this sandboxed build."
            } else {
                "macOS could not move the item to Trash."
            };
            // Localized descriptions can include the user's absolute path.
            return Err(format!("{message} Foundation error {}.", error.code()));
        }
        Ok(result.filter(|url| url.isFileURL()).map(|url| {
            // Copy the path while the returned NSURL and autorelease pool are live.
            let path = unsafe { CStr::from_ptr(url.fileSystemRepresentation().as_ptr()) };
            PathBuf::from(OsStr::from_bytes(path.to_bytes()))
        }))
    })
}
