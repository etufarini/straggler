use super::{
    folder::{allowed_name, Folder},
    EditPolicy,
};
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

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSettings {
    pub read: bool,
    pub edit: Option<EditPolicy>,
    pub bash: Option<super::Bash>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreferences {
    pub name: String,
    pub settings: FileSettings,
    pub show_automatic_warning: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RememberedFolder {
    path: Vec<u8>,
    identity: (u64, u64),
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bookmark: Option<Vec<u8>>,
    #[serde(default)]
    pub settings: FileSettings,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agents_fingerprint: Option<String>,
    #[serde(default)]
    pub automatic_notice_seen: bool,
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
            settings: FileSettings {
                read: true,
                ..FileSettings::default()
            },
            agents_fingerprint: None,
            automatic_notice_seen: false,
        };
        record.name()?;
        Ok(record)
    }

    pub fn preferences(&self, show_automatic_warning: bool) -> Result<FilePreferences> {
        Ok(FilePreferences {
            name: self.name()?.to_owned(),
            settings: self.settings,
            show_automatic_warning,
        })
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

// Accept the old boolean only under its historical key. It grants no permissions.
impl<'de> Deserialize<'de> for FileSettings {
    fn deserialize<D: serde::Deserializer<'de>>(input: D) -> std::result::Result<Self, D::Error> {
        #[derive(Deserialize, Default)]
        #[serde(default, deny_unknown_fields)]
        struct Record {
            read: bool,
            edit: Option<EditPolicy>,
            bash: Option<super::Bash>,
            #[serde(rename = "execute")]
            _legacy: bool,
        }
        let record = Record::deserialize(input)?;
        Ok(Self {
            read: record.read,
            edit: record.edit,
            bash: record.bash,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn legacy_execution_never_enables_bash() {
        assert!(serde_json::from_value::<FileSettings>(
            json!({"execute":{"automatic":true,"writable":true}})
        )
        .is_err());
        assert!(serde_json::from_value::<FileSettings>(json!({"bash":true})).is_err());
        for old in [true, false] {
            let settings: FileSettings =
                serde_json::from_value(json!({"read":true,"execute":old})).unwrap();
            assert!(settings.read && settings.bash.is_none());
            assert!(serde_json::to_value(settings)
                .unwrap()
                .get("execute")
                .is_none());
        }
    }

    #[test]
    fn legacy_folder_records_keep_their_identity_and_start_paused() {
        let record: RememberedFolder = serde_json::from_value(json!({
            "path": b"/synthetic/folder", "identity": [7, 42]
        }))
        .unwrap();
        assert_eq!(record.name().unwrap(), "folder");
        assert_eq!(record.identity, (7, 42));
        assert!(!record.settings.read);
        assert!(record.settings.edit.is_none());
        assert!(record.settings.bash.is_none());
        assert!(record.agents_fingerprint.is_none());
    }
}
