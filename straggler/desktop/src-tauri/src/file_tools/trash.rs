use super::folder::{Folder, ParentPlan, Version};
use crate::{configuration::environment::Environment, Result};
use std::{
    ffi::CString,
    fs::{self, File, OpenOptions},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::Path,
};
use uuid::Uuid;

#[cfg(target_os = "linux")]
use super::folder::open_at;
#[cfg(target_os = "linux")]
use std::{
    ffi::CStr,
    io::Write,
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::ffi::OsStrExt,
    },
};

pub(super) struct Trash {
    files: File,
    #[cfg(target_os = "linux")]
    info: File,
}

impl Trash {
    pub fn open(environment: &Environment) -> Result<Self> {
        #[cfg(target_os = "macos")]
        {
            if cfg!(feature = "app-store") {
                return Err("System Trash is unavailable in this sandboxed build.".into());
            }
            let root = environment.home.join(".Trash");
            create_private_directory(&root)?;
            Ok(Self {
                files: open_private_directory(&root)?,
            })
        }
        #[cfg(target_os = "linux")]
        {
            let base = environment
                .variables
                .get(std::ffi::OsStr::new("XDG_DATA_HOME"))
                .map(std::path::PathBuf::from)
                .filter(|root| root.is_absolute())
                .unwrap_or_else(|| environment.home.join(".local/share"));
            let root = base.join("Trash");
            create_private_directory(&root)?;
            let access = open_private_directory(&root)?;
            Ok(Self {
                files: child_directory(&access, c"files")?,
                info: child_directory(&access, c"info")?,
            })
        }
    }

    pub fn put(
        &self,
        folder: &Folder,
        path: &str,
        plan: &ParentPlan,
        version: &Version,
        id: Uuid,
        before_publish: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        folder.verify_root_path()?;
        let (origin, _) = folder.verified_parent(path, plan)?;
        if origin.metadata().map_err(trash_error)?.dev()
            != self.files.metadata().map_err(trash_error)?.dev()
        {
            return Err("System Trash is on a different filesystem. The file was kept.".into());
        }
        let target = CString::new(id.to_string()).unwrap();

        #[cfg(target_os = "linux")]
        let info_name = {
            let location = folder.path().join(path);
            let name = info_filename(id);
            self.save_info(&name, &location)?;
            name
        };

        let result = (|| {
            before_publish()?;
            folder.verify_root_path()?;
            let (origin, name) = folder.verified_parent(path, plan)?;
            folder.transfer_verified((&origin, &name), (&self.files, &target), version)
        })();

        #[cfg(target_os = "linux")]
        if result.is_err()
            && super::folder::metadata_at(&self.files, &target)
                .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
        {
            remove_info(&self.info, &info_name);
        }
        result
    }

    pub fn restore(
        &self,
        folder: &Folder,
        path: &str,
        plan: &ParentPlan,
        version: &Version,
        id: Uuid,
    ) -> Result<()> {
        folder.verify_root_path()?;
        let (target, name) = folder.verified_parent(path, plan)?;
        let origin = CString::new(id.to_string()).unwrap();
        folder
            .transfer_verified((&self.files, &origin), (&target, &name), version)
            .map_err(|error| format!("Cannot restore the item from Trash. {error}"))?;
        #[cfg(target_os = "linux")]
        remove_info(&self.info, &info_filename(id));
        Ok(())
    }

    #[cfg(target_os = "linux")]
    fn save_info(&self, name: &CStr, original: &Path) -> Result<()> {
        use std::fmt::Write as _;
        let mut path = String::new();
        for &byte in original.as_os_str().as_bytes() {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b'-' | b'.' | b'_' | b'~') {
                path.push(char::from(byte));
            } else {
                write!(path, "%{byte:02X}").unwrap();
            }
        }
        let date = deletion_date()?;
        let fd = unsafe {
            libc::openat(
                self.info.as_raw_fd(),
                name.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_CLOEXEC | libc::O_NOFOLLOW,
                0o600,
            )
        };
        if fd < 0 {
            return Err(trash_error(std::io::Error::last_os_error()));
        }
        let mut file = unsafe { File::from_raw_fd(fd) };
        let result = writeln!(file, "[Trash Info]\nPath={path}\nDeletionDate={date}")
            .and_then(|()| file.sync_all());
        if let Err(error) = result {
            remove_info(&self.info, name);
            return Err(trash_error(error));
        }
        Ok(())
    }
}

fn create_private_directory(path: &Path) -> Result<()> {
    fs::DirBuilder::new()
        .mode(0o700)
        .recursive(true)
        .create(path)
        .map_err(trash_error)
}

fn open_private_directory(path: &Path) -> Result<File> {
    let directory = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_CLOEXEC | libc::O_NOFOLLOW)
        .open(path)
        .map_err(trash_error)?;
    check_private(&directory)?;
    Ok(directory)
}

fn check_private(directory: &File) -> Result<()> {
    let metadata = directory.metadata().map_err(trash_error)?;
    if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & 0o077 != 0 {
        return Err(
            "System Trash is unavailable because its directory permissions are unsafe.".into(),
        );
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn child_directory(parent: &File, name: &CStr) -> Result<File> {
    let status = unsafe { libc::mkdirat(parent.as_raw_fd(), name.as_ptr(), 0o700) };
    if status < 0 {
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(trash_error(error));
        }
    }
    let directory =
        open_at(parent, name, libc::O_RDONLY | libc::O_DIRECTORY).map_err(trash_error)?;
    check_private(&directory)?;
    Ok(directory)
}

#[cfg(target_os = "linux")]
fn info_filename(id: Uuid) -> CString {
    CString::new(format!("{id}.trashinfo")).unwrap()
}

#[cfg(target_os = "linux")]
fn remove_info(directory: &File, name: &CStr) {
    // This removes only Straggler's metadata, never a trashed file.
    unsafe { libc::unlinkat(directory.as_raw_fd(), name.as_ptr(), 0) };
}

#[cfg(target_os = "linux")]
fn deletion_date() -> Result<String> {
    let now = unsafe { libc::time(std::ptr::null_mut()) };
    let mut time = std::mem::MaybeUninit::uninit();
    if now < 0 || unsafe { libc::localtime_r(&now, time.as_mut_ptr()) }.is_null() {
        return Err("System Trash could not determine the current date.".into());
    }
    let mut date = [0; 32];
    let length = unsafe {
        libc::strftime(
            date.as_mut_ptr(),
            date.len(),
            c"%Y-%m-%dT%H:%M:%S".as_ptr(),
            time.as_ptr(),
        )
    };
    if length == 0 {
        return Err("System Trash could not format the current date.".into());
    }
    Ok(unsafe { CStr::from_ptr(date.as_ptr()) }
        .to_string_lossy()
        .into_owned())
}

fn trash_error(error: std::io::Error) -> String {
    format!("System Trash is unavailable: {error}")
}
