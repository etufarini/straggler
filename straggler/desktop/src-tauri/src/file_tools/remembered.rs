use super::folder::{allowed_name, Folder};
use crate::{files::write_atomic, Result};
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsStr,
    fs::{self, DirBuilder, OpenOptions},
    io::{self, Read},
    os::unix::{
        ffi::OsStrExt,
        fs::{DirBuilderExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

const MAX_RECORD_BYTES: u64 = 256 * 1024;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RememberedFolder {
    path: Vec<u8>,
    identity: (u64, u64),
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bookmark: Option<Vec<u8>>,
}

impl RememberedFolder {
    pub fn from_folder(folder: &Folder) -> Result<Self> {
        let record = Self {
            path: folder.path().as_os_str().as_bytes().to_vec(),
            identity: folder.identity(),
            #[cfg(feature = "app-store")]
            bookmark: Some(
                crate::model_access::Scope::directory_bookmark(folder.path())
                    .map_err(|_| "Cannot remember this folder’s permission.".to_owned())?,
            ),
            #[cfg(not(feature = "app-store"))]
            bookmark: None,
        };
        record.name()?;
        Ok(record)
    }

    pub fn path(&self) -> &Path {
        Path::new(OsStr::from_bytes(&self.path))
    }

    pub fn name(&self) -> Result<&str> {
        self.path()
            .file_name()
            .and_then(OsStr::to_str)
            .filter(|name| allowed_name(name))
            .ok_or_else(|| "The remembered folder has an invalid name. Link it again.".into())
    }

    pub fn matches(&self, folder: &Folder) -> bool {
        folder.path() == self.path() && folder.identity() == self.identity
    }

    #[cfg(feature = "app-store")]
    pub fn start_scope(&self) -> Result<crate::model_access::Scope> {
        let bytes = self
            .bookmark
            .as_deref()
            .ok_or("Link this folder again to renew its permission.")?;
        crate::model_access::Scope::resolve(bytes)
            .map(|(scope, _)| scope)
            .map_err(|_| "Link this folder again to renew its permission.".into())
    }

    pub fn load(directory: &Path) -> Result<Option<Self>> {
        let path = Self::record_path(directory)?;
        let invalid = "Cannot read the remembered folder. Link the folder again.";
        let file = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(format!("Cannot read the remembered folder: {error}")),
        };
        if !file.metadata().map_err(|_| invalid)?.is_file() {
            return Err(invalid.into());
        }
        let mut bytes = Vec::new();
        file.take(MAX_RECORD_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| invalid)?;
        if bytes.len() as u64 > MAX_RECORD_BYTES {
            return Err(invalid.into());
        }
        let record: Self = serde_json::from_slice(&bytes).map_err(|_| invalid)?;
        if !record.path().is_absolute() || record.path.contains(&0) {
            return Err(invalid.into());
        }
        record.name()?;
        Ok(Some(record))
    }

    pub fn save(&self, directory: &Path) -> Result<()> {
        let path = Self::record_path(directory)?;
        let bytes = serde_json::to_vec(self).map_err(|_| "Cannot encode the remembered folder.")?;
        if bytes.len() as u64 > MAX_RECORD_BYTES {
            return Err("The remembered folder exceeds the storage limit.".into());
        }
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(directory)
            .map_err(|error| format!("Cannot create chat storage for the folder: {error}"))?;
        write_atomic(&path, &bytes)
    }

    pub fn remove(directory: &Path) -> Result<()> {
        match fs::remove_file(Self::record_path(directory)?) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!("Cannot forget the linked folder: {error}")),
        }
    }

    fn record_path(directory: &Path) -> Result<PathBuf> {
        match fs::symlink_metadata(directory) {
            Ok(metadata) if metadata.is_dir() => (),
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            _ => return Err("Chat storage for the linked folder is unavailable.".into()),
        }
        // Chat deletion and project recovery already own this private directory.
        Ok(directory.join("linked-folder.json"))
    }
}
