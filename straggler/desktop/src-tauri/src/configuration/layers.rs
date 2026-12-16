//! Applied launch settings. Chat defaults keep their independent write queue and file.
use super::{settings::literal, storage::Store};
use crate::{
    files::write_atomic, generation::chat_default_fields, Configuration, Result, Settings,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
};

type Fields = BTreeMap<String, String>;

// The selected path identifies an override record. It cannot itself be overridden.
const MODEL_FIELDS: &[&str] = &[
    "chat_template_file",
    "chat_reasoning_effort",
    "context",
    "cache_type_k",
    "cache_type_v",
    "gpu_layers",
    "prompt_processing",
    "engram_file",
    "engram_loading",
    "mtp",
    "mtp_file",
];

fn model_identity(path: &str) -> Result<String> {
    let source = Path::new(path);
    if !literal(path) || !source.is_absolute() {
        return Err("A model must have an absolute path.".into());
    }
    // Remain stable while a disk is offline. Keys are data, never storage paths or access grants.
    let mut normalized = PathBuf::new();
    for component in source.components() {
        match component {
            Component::ParentDir => {
                normalized.pop();
            }
            Component::CurDir => {}
            _ => normalized.push(component),
        }
    }
    let key = normalized.to_string_lossy();
    if !key.to_ascii_lowercase().ends_with(".gguf") {
        return Err("Invalid model path.".into());
    }
    Ok(key.into_owned())
}

fn model_fields(fields: &Fields) -> Fields {
    fields
        .iter()
        .filter(|(key, _)| MODEL_FIELDS.contains(&key.as_str()))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect()
}

fn launch_fields(settings: &Settings) -> Fields {
    let mut fields = settings.fields();
    for name in chat_default_fields() {
        fields.remove(name);
    }
    fields
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Layers {
    global: Fields,
    models: BTreeMap<String, Fields>,
    // Detect replacement or edits while the desktop owns its session lock.
    #[serde(skip)]
    revision: Option<[u8; 32]>,
}

impl Layers {
    fn validate(&self) -> Result<()> {
        let mut fields = Settings::default().fields();
        if self
            .global
            .keys()
            .any(|key| !fields.contains_key(key) || chat_default_fields().any(|name| name == key))
        {
            return Err("Invalid global launch setting.".into());
        }
        fields.extend(self.global.clone());
        let global = Settings::from_fields(fields.clone())?.validated()?;
        if !global.model.is_empty() {
            model_identity(&global.model)?;
        }
        for (path, overrides) in &self.models {
            if model_identity(path)? != *path
                || overrides
                    .keys()
                    .any(|key| !MODEL_FIELDS.contains(&key.as_str()))
            {
                return Err("Invalid model override record.".into());
            }
            let mut effective = fields.clone();
            effective.extend(overrides.clone());
            Settings::from_fields(effective)?.validated()?;
        }
        Ok(())
    }

    pub(crate) fn resolve(&self, current: &Settings, model: &str) -> Result<Settings> {
        let mut values = current.fields();
        values.extend(model_fields(&self.global));
        if !model.is_empty() {
            if let Some(overrides) = self.models.get(&model_identity(model)?) {
                values.extend(overrides.clone());
            }
        }
        values.insert("model".into(), model.into());
        Settings::from_fields(values)?.validated()
    }

    pub(crate) fn apply(&mut self, settings: &Settings) -> Result<()> {
        let mut values = launch_fields(settings);
        if !settings.model.is_empty() {
            let path = model_identity(&settings.model)?;
            let mut overrides = Fields::new();
            for key in MODEL_FIELDS {
                let value = values.remove(*key).expect("model field");
                if self.global[*key] != value {
                    overrides.insert((*key).into(), value);
                }
            }
            if overrides.is_empty() {
                self.models.remove(&path);
            } else {
                self.models.insert(path, overrides);
            }
        }
        self.global.extend(values);
        Ok(())
    }

    pub(crate) fn describe(&self, config: &mut Configuration) {
        config.model_defaults = model_fields(&self.global);
        // Send only overrides for selectable models, keyed by their exact UI paths.
        for model in &config.models {
            let Ok(key) = model_identity(&model.path) else {
                continue;
            };
            if let Some(values) = self.models.get(&key) {
                config
                    .model_overrides
                    .insert(model.path.clone(), values.clone());
            }
        }
    }
}

impl Store {
    fn layers_path(&self) -> PathBuf {
        self.environment.config.join("settings-v2.json")
    }

    fn read_layers(&self) -> Result<Option<Layers>> {
        let path = self.layers_path();
        match path.symlink_metadata() {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(format!("Cannot inspect launch settings: {error}")),
            Ok(meta) if !meta.is_file() => {
                return Err("Launch settings must be a regular file.".into())
            }
            Ok(_) => {}
        }
        let bytes =
            fs::read(path).map_err(|error| format!("Cannot read launch settings: {error}"))?;
        let mut layers: Layers = serde_json::from_slice(&bytes).map_err(|error| {
            format!(
                "Invalid launch settings at line {}, column {}.",
                error.line(),
                error.column()
            )
        })?;
        layers.validate()?;
        layers.revision = Some(Sha256::digest(&bytes).into());
        Ok(Some(layers))
    }

    pub fn initial_settings(&self) -> Result<Settings> {
        let (layers, global) = self.load_layers()?;
        layers.resolve(&global, &global.model)
    }

    pub(crate) fn load_layers(&self) -> Result<(Layers, Settings)> {
        let mut layers = self.read_layers()?.unwrap_or_default();
        let mut fields = Settings::default().fields();
        fields.extend(layers.global);
        let global = self.initial_settings_from(Settings::from_fields(fields)?)?;
        layers.global = launch_fields(&global);
        if layers.revision.is_none() {
            // Validate every original input before publishing. Never replace a concurrent migration.
            self.write_layers(&mut layers)?;
        }
        Ok((layers, global))
    }

    pub(crate) fn write_layers(&self, layers: &mut Layers) -> Result<()> {
        layers.validate()?;
        let bytes = serde_json::to_vec_pretty(layers).map_err(|error| error.to_string())?;
        let path = self.layers_path();
        if let Some(revision) = layers.revision {
            if self.read_layers()?.and_then(|saved| saved.revision) != Some(revision) {
                return Err(
                    "Launch settings changed on disk. Reopen Straggler before saving.".into(),
                );
            }
            write_atomic(&path, &bytes)?;
        } else {
            self.create_layers(&bytes)?;
        }
        layers.revision = Some(Sha256::digest(&bytes).into());
        Ok(())
    }

    fn create_layers(&self, bytes: &[u8]) -> Result<()> {
        let path = self.layers_path();
        let stage = || -> std::io::Result<()> {
            fs::create_dir_all(&self.environment.config)?;
            let mut temporary = tempfile::NamedTempFile::new_in(&self.environment.config)?;
            temporary.write_all(bytes)?;
            temporary.as_file().sync_all()?;
            temporary
                .persist_noclobber(path)
                .map_err(|error| error.error)?;
            Ok(())
        };
        stage().map_err(|error| {
            format!("Cannot initialize launch settings. Original files were kept: {error}")
        })
    }
}

impl Settings {
    // Standalone settings (for example a decoded profile) have no stored overrides.
    pub fn select_model(&mut self, model: String) {
        if self.model != model {
            let mut fields = self.fields();
            fields.extend(model_fields(&Self::default().fields()));
            *self = Self::from_fields(fields).expect("known model fields");
            self.model = model;
        }
    }
}

#[test]
fn override_allowlist_matches_the_registry_without_allowing_identity_changes() {
    use std::collections::BTreeSet;
    let registry: serde_json::Value =
        serde_json::from_str(include_str!("../../../src/domain/settingsRegistry.json")).unwrap();
    let declared: BTreeSet<_> = registry["model"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .filter(|key| *key != "model")
        .collect();
    assert_eq!(declared, MODEL_FIELDS.iter().copied().collect());
}

#[test]
fn concurrent_migration_preserves_the_first_complete_file_and_cleans_up_staging() {
    use super::environment::Environment;
    let home = tempfile::tempdir().unwrap();
    let env = Environment::from_variables(
        BTreeMap::from([("HOME".into(), home.path().as_os_str().to_owned())]),
        None,
    )
    .unwrap();
    let store = Store::new(env).unwrap();
    let (mut original, _) = store.load_layers().unwrap();
    let bytes = fs::read(store.layers_path()).unwrap();
    original.global.insert("threads".into(), "9".into());
    original.revision = None;
    assert!(store.write_layers(&mut original).is_err());
    assert_eq!(fs::read(store.layers_path()).unwrap(), bytes);
    assert_eq!(fs::read_dir(&store.environment.config).unwrap().count(), 1);
}
