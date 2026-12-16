//! Named configurations contain only the selected sections. The chat overlay is session state.
use super::{
    chat_defaults,
    layers::{model_fields, model_identity, Fields, MODEL_FIELDS},
    storage::{profile_name, readable_model, Store},
};
use crate::{
    files::write_atomic, generation::chat_default_fields, Configuration, Result, Runtime, Settings,
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io::Read, path::Path};

type Entries = BTreeMap<String, Setup>;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Setup {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_settings: Option<Fields>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat: Option<Fields>,
}

pub(crate) fn chat_values(settings: &Settings) -> Fields {
    select_chat(&settings.fields())
}

fn select_chat(values: &Fields) -> Fields {
    chat_default_fields()
        .map(|key| (key.into(), values[key].clone()))
        .collect()
}

impl Setup {
    fn legacy(settings: &Settings) -> Self {
        let values = settings.fields();
        Self {
            model: Some(settings.model.clone()),
            model_settings: Some(model_fields(&values)),
            chat: Some(select_chat(&values)),
        }
    }

    fn check_model(&self, config: &Configuration) -> Result<()> {
        if let Some(model) = &self.model {
            if !config.models.iter().any(|entry| &entry.path == model) || !readable_model(model) {
                return Err(
                    "This model is unavailable. Check the models folder before continuing.".into(),
                );
            }
        }
        Ok(())
    }

    fn validate(&self) -> Result<()> {
        if self == &Self::default() {
            return Err("Include at least one configuration part.".into());
        }
        if let Some(path) = &self.model {
            model_identity(path)?;
        }
        let mut values = Settings::default().fields();
        if let Some(fields) = &self.model_settings {
            if fields.len() != MODEL_FIELDS.len()
                || MODEL_FIELDS.iter().any(|key| !fields.contains_key(*key))
            {
                return Err("Invalid or incomplete model settings.".into());
            }
            values.extend(fields.clone());
        }
        if let Some(fields) = &self.chat {
            if fields.len() != chat_default_fields().count()
                || chat_default_fields().any(|key| !fields.contains_key(key))
            {
                return Err("Invalid or incomplete chat settings.".into());
            }
            values.extend(fields.clone());
        }
        Settings::from_fields(values)?.validated()?;
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transfer {
    pub version: u8,
    pub name: String,
    pub setup: Setup,
}

fn check_name(name: &str) -> Result<()> {
    if !profile_name(name) {
        return Err("Start the name with a letter or digit. Use up to 80 English letters, digits, spaces, dots, underscores or hyphens.".into());
    }
    Ok(())
}

fn read_file(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let metadata = path
        .symlink_metadata()
        .map_err(|error| format!("Cannot inspect configuration: {error}"))?;
    if !metadata.is_file() {
        return Err("Choose a regular configuration file.".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(limit + 1).read_to_end(&mut bytes))
        .map_err(|error| format!("Cannot read configuration: {error}"))?;
    if bytes.len() as u64 > limit {
        return Err("Configuration data is too large.".into());
    }
    Ok(bytes)
}

const MAX_TRANSFER: u64 = 1024 * 1024;
const MAX_LIBRARY: u64 = 64 * MAX_TRANSFER;

pub fn read_import(path: &Path) -> Result<Transfer> {
    let bytes = read_file(path, MAX_TRANSFER)?;
    let transfer: Transfer = if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("conf"))
    {
        let text = std::str::from_utf8(&bytes).map_err(|_| "Invalid configuration text.")?;
        let settings = Settings::from_profile(text).map_err(|_| "Invalid legacy configuration.")?;
        Transfer {
            version: 1,
            name: path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .into(),
            setup: Setup::legacy(&settings),
        }
    } else {
        serde_json::from_slice(&bytes).map_err(|_| "Invalid configuration JSON.")?
    };
    if transfer.version != 1 {
        return Err("Unsupported configuration version.".into());
    }
    transfer.setup.validate()?;
    Ok(transfer)
}

const LIBRARY_FILE: &str = "configurations-v1.json";

impl Store {
    fn library(&self) -> Result<Entries> {
        let path = self.environment.config.join(LIBRARY_FILE);
        match path.symlink_metadata() {
            Ok(_) => {
                let entries: Entries = serde_json::from_slice(&read_file(&path, MAX_LIBRARY)?)
                    .map_err(|_| "Cannot parse the configuration library. The file was kept.")?;
                for (name, setup) in &entries {
                    check_name(name)?;
                    setup.validate()?;
                }
                Ok(entries)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let mut entries = Entries::new();
                for name in self.profiles()? {
                    let source = self.profile_path(&name)?;
                    let transfer = read_import(&source).map_err(|error| {
                        format!("Cannot migrate configuration “{name}”: {error}")
                    })?;
                    entries.insert(name, transfer.setup);
                }
                // A missing model must not prevent recovery of a legacy profile.
                self.write_library(&entries, true)?;
                Ok(entries)
            }
            Err(error) => Err(format!("Cannot inspect configurations: {error}")),
        }
    }

    fn write_library(&self, entries: &Entries, create: bool) -> Result<()> {
        let bytes = serde_json::to_vec_pretty(entries).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_LIBRARY {
            return Err("Configuration library is too large.".into());
        }
        let path = self.environment.config.join(LIBRARY_FILE);
        if !create {
            return write_atomic(&path, &bytes);
        }
        super::storage::publish_new(&path, &bytes).map_err(|error| {
            format!("Cannot initialize configurations. Original profiles were kept: {error}")
        })
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    List,
    Save {
        name: String,
        setup: Setup,
        replace: bool,
    },
    Import {
        name: String,
        setup: Setup,
    },
    Activate {
        name: String,
        setup: Setup,
    },
    Leave,
    Rename {
        name: String,
        target: String,
    },
    Duplicate {
        name: String,
        target: String,
    },
    Delete {
        name: String,
        confirmed: bool,
    },
}

#[derive(Serialize)]
pub struct Library {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    pub entries: Entries,
    pub configuration: Configuration,
}

impl Configuration {
    pub(crate) fn switch_chat(&mut self, chat: Option<&Fields>) -> Result<()> {
        let base = self
            .default_chat
            .take()
            .unwrap_or_else(|| chat_values(&self.settings));
        self.settings = chat_defaults::merge(&self.settings, chat.unwrap_or(&base).clone())?;
        self.generation_preset = self.settings.generation_preset();
        if chat.is_some() {
            self.default_chat = Some(base);
        }
        Ok(())
    }
}

impl Runtime {
    pub fn configuration_action(&self, action: Action) -> Result<Library> {
        let mut workspace = self.workspace.lock().map_err(|error| error.to_string())?;
        let mut config = workspace
            .configuration
            .clone()
            .ok_or("Load settings first.")?;
        let store = &self.native.store;
        // A damaged library must never trap the user in a temporary chat.
        let (mut entries, warning) = match store.library() {
            Ok(entries) => (entries, None),
            Err(error) if matches!(action, Action::Leave) => (Entries::new(), Some(error)),
            Err(error) => return Err(error),
        };
        let mut active = config.current_profile.clone();
        let mut change_chat = false;
        let mut save_launch = false;
        let importing = matches!(action, Action::Import { .. });
        let rename = matches!(action, Action::Rename { .. });
        let replace = matches!(action, Action::Save { replace: true, .. });
        let write = match action {
            Action::List => false,
            Action::Save { name, setup, .. } | Action::Import { name, setup } => {
                check_name(&name)?;
                setup.validate()?;
                if entries.contains_key(&name) != replace {
                    return Err(
                        "Choose a new name or confirm replacement of an existing configuration."
                            .into(),
                    );
                }
                if !importing {
                    setup.check_model(&config)?;
                    active = Some(name.clone());
                    change_chat = true;
                }
                entries.insert(name, setup);
                true
            }
            Action::Activate { name, setup } => {
                if entries.get(&name) != Some(&setup) {
                    return Err("The configuration changed. Review it again.".into());
                }
                setup.check_model(&config)?;
                // Loading a named part leaves every unchecked part untouched.
                save_launch = setup.model.is_some() || setup.model_settings.is_some();
                if let Some(model) = setup.model {
                    config.settings.model = model;
                }
                if let Some(fields) = setup.model_settings {
                    if config.settings.model.is_empty() {
                        return Err("Choose a local model before loading model settings.".into());
                    }
                    let mut values = config.settings.fields();
                    values.extend(fields);
                    config.settings = Settings::from_fields(values)?.validated()?;
                }
                active = Some(name);
                change_chat = true;
                false
            }
            Action::Leave => {
                active = None;
                change_chat = true;
                false
            }
            Action::Rename { name, target } | Action::Duplicate { name, target } => {
                check_name(&target)?;
                if entries.contains_key(&target) {
                    return Err("Choose an unused configuration name.".into());
                }
                let setup = if rename {
                    entries.remove(&name)
                } else {
                    entries.get(&name).cloned()
                }
                .ok_or("Configuration not found.")?;
                if rename && active.as_ref() == Some(&name) {
                    active = Some(target.clone());
                }
                entries.insert(target, setup);
                true
            }
            Action::Delete { name, confirmed } => {
                if !confirmed {
                    return Err("Confirm configuration deletion.".into());
                }
                entries.remove(&name).ok_or("Configuration not found.")?;
                if active.as_ref() == Some(&name) {
                    active = None;
                    change_chat = true;
                }
                true
            }
        };
        if change_chat {
            config.switch_chat(
                active
                    .as_ref()
                    .and_then(|name| entries.get(name))
                    .and_then(|setup| setup.chat.as_ref()),
            )?;
        }
        // Publish only after validating the temporary chat. A failed disk write
        // must leave the previous selection and chat owner in memory.
        if save_launch {
            let layers = workspace.layers.clone().ok_or("Load settings first.")?;
            let server = self.server.lock().map_err(|error| error.to_string())?;
            config.restart_required = server.child.is_some()
                && server
                    .settings
                    .as_ref()
                    .is_some_and(|running| !running.same_server_configuration(&config.settings));
            drop(server);
            self.commit_launch_settings(&mut workspace, layers, &mut config, true)?;
        }
        if write {
            store.write_library(&entries, false)?;
        }
        if change_chat || active != config.current_profile {
            workspace.profile = active.clone();
            workspace.saved = None;
            config.current_profile = active;
            config.saved_settings = None;
            config.modified = false;
            workspace.configuration = Some(config.clone());
        }
        Ok(Library {
            warning,
            entries,
            configuration: config,
        })
    }
}
