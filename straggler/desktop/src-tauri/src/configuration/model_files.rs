use crate::Result;
use serde::Deserialize;
use std::{fs::File, io::Read, path::Path};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelFileKind {
    Template,
    Mtp,
    Dspark,
}

impl ModelFileKind {
    pub fn title(self) -> &'static str {
        match self {
            Self::Template => "Choose chat template",
            Self::Mtp => "Choose MTP file",
            Self::Dspark => "Choose DSpark draft file",
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Self::Template => "jinja",
            Self::Mtp | Self::Dspark => "gguf",
        }
    }

    pub fn validate(self, path: &Path) -> Result<()> {
        match self {
            Self::Template => super::templates::validate(path),
            Self::Mtp => validate_draft(path, "MTP file"),
            Self::Dspark => validate_draft(path, "DSpark draft file"),
        }
    }
}

pub fn readable(path: &Path, label: &str) -> Result<File> {
    if !path.is_absolute() || !path.to_str().is_some_and(super::settings::literal) {
        return Err(format!(
            "{label} requires an absolute UTF-8 path without line breaks."
        ));
    }
    let metadata = path
        .metadata()
        .map_err(|error| format!("Cannot read {label} {}: {error}", path.display()))?;
    if !metadata.is_file() {
        return Err(format!(
            "{label} must be a readable file: {}",
            path.display()
        ));
    }
    File::open(path).map_err(|error| format!("Cannot read {label} {}: {error}", path.display()))
}

fn validate_draft(path: &Path, label: &str) -> Result<()> {
    let mut file = readable(path, label)?;
    let mut magic = [0; 4];
    if file.read_exact(&mut magic).is_err() || magic != *b"GGUF" {
        return Err(format!("{label} must be a GGUF file: {}", path.display()));
    }
    // llama.cpp owns architecture and target-model compatibility checks.
    Ok(())
}
