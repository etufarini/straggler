#[cfg(target_os = "linux")]
mod linux;
#[cfg(any(target_os = "macos", test))]
mod macos;

use super::folder::{Folder, ParentPlan, Version};
use crate::{configuration::environment::Environment, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;
use uuid::Uuid;

#[cfg(test)]
pub(super) use macos::open_directory;
#[cfg(any(target_os = "macos", test))]
pub(super) use macos::MacTrash;

#[derive(Deserialize, Serialize)]
pub(super) enum Location {
    // Foundation only provides the path after moving the item.
    AwaitingPath,
    Path(Vec<u8>),
}

impl Location {
    pub fn validate(&self) -> Result<()> {
        use std::{ffi::OsStr, os::unix::ffi::OsStrExt, path::Component};

        if let Self::Path(bytes) = self {
            let path = Path::new(OsStr::from_bytes(bytes));
            if !path.is_absolute()
                || path.file_name().is_none()
                || bytes.len() >= libc::PATH_MAX as usize
                || bytes.contains(&0)
                || path.components().any(|part| part == Component::ParentDir)
            {
                return Err("The saved Trash location is invalid.".into());
            }
        }
        Ok(())
    }
}

pub(super) struct Trash(Backend);

enum Backend {
    #[cfg(target_os = "linux")]
    Linux(linux::LinuxTrash),
    #[cfg(any(target_os = "macos", test))]
    Mac(MacTrash),
}

impl Trash {
    pub fn open(environment: &Environment) -> Result<Self> {
        #[cfg(target_os = "linux")]
        {
            linux::LinuxTrash::open(environment).map(|trash| Self(Backend::Linux(trash)))
        }
        #[cfg(target_os = "macos")]
        {
            Ok(Self(Backend::Mac(MacTrash::system(&environment.home))))
        }
    }

    #[cfg(test)]
    pub fn with_macos(trash: MacTrash) -> Self {
        Self(Backend::Mac(trash))
    }

    pub fn pending_location(&self) -> Option<Location> {
        match self.0 {
            #[cfg(target_os = "linux")]
            Backend::Linux(_) => None,
            #[cfg(any(target_os = "macos", test))]
            Backend::Mac(_) => Some(Location::AwaitingPath),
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
    ) -> Result<Option<Location>> {
        match &self.0 {
            #[cfg(target_os = "linux")]
            Backend::Linux(trash) => trash
                .put(folder, path, plan, version, id, before_publish)
                .map(|()| None),
            #[cfg(any(target_os = "macos", test))]
            Backend::Mac(trash) => {
                let _ = id;
                trash.put(folder, path, plan, version, before_publish)
            }
        }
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
        match &self.0 {
            #[cfg(target_os = "linux")]
            Backend::Linux(trash) => {
                if location.is_some() {
                    return Err("This item was moved to Trash on macOS.".into());
                }
                trash.restore(folder, path, plan, version, id)
            }
            #[cfg(any(target_os = "macos", test))]
            Backend::Mac(trash) => trash.restore(folder, path, plan, version, id, location),
        }
    }
}
