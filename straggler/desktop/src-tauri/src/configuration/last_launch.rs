//! Only a healthy, non-temporary run can replace the last launch. Chat text
//! stays in its own store, including when a named configuration is active.
use super::{
    layers::{launch_fields, model_fields, model_identity, Fields},
    setups::{chat_values, read_file, Setup},
    storage::{profile_name, Store},
};
use crate::{files::write_atomic, Configuration, Result, Runtime, Settings};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

const FILE: &str = "last-launch-v1.json";
const LIMIT: u64 = 1024 * 1024;
const CHANGED: &str = "The last launch changed. Reopen Straggler before trying again.";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub model: String,
    pub context: String,
    pub device: String,
    pub profile: Option<String>,
    pub revision: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Snapshot {
    backend: String,
    launch: Fields,
    profile: Option<(String, [u8; 32])>,
}

fn fingerprint(setup: &Setup) -> Result<[u8; 32]> {
    Ok(Sha256::digest(serde_json::to_vec(setup).map_err(|e| e.to_string())?).into())
}

impl Snapshot {
    pub(crate) fn capture(store: &Store, config: &Configuration, settings: &Settings) -> Self {
        let launch = launch_fields(settings);
        let profile = config.current_profile.as_ref().and_then(|name| {
            let setup = store.library().ok()?.remove(name)?;
            if setup.model.as_ref().is_some_and(|m| m != &settings.model)
                || setup
                    .model_settings
                    .as_ref()
                    .is_some_and(|s| *s != model_fields(&launch))
                || setup
                    .chat
                    .as_ref()
                    .is_some_and(|s| *s != chat_values(settings))
            {
                return None;
            }
            Some((name.clone(), fingerprint(&setup).ok()?))
        });
        Self {
            backend: config.llama_dir.clone(),
            launch,
            profile,
        }
    }

    fn settings(&self, current: &Settings) -> Result<Settings> {
        if !self.launch.keys().eq(launch_fields(current).keys())
            || self
                .profile
                .as_ref()
                .is_some_and(|(name, _)| !profile_name(name))
            || (!self.backend.is_empty() && !Path::new(&self.backend).is_absolute())
        {
            return Err("Invalid last launch settings.".into());
        }
        let mut values = current.fields();
        values.extend(self.launch.clone());
        let settings = Settings::from_fields(values)?.validated()?;
        model_identity(&settings.model)?;
        Ok(settings)
    }

    pub(crate) fn restore(
        &self,
        runtime: &Runtime,
        config: &mut Configuration,
    ) -> Result<Settings> {
        if config.llama_dir != self.backend {
            return Err("The backend selection changed. Select the previous backend or launch the current settings.".into());
        }
        if !config
            .models
            .iter()
            .any(|entry| entry.path == self.launch["model"])
        {
            return Err(
                "The last model is unavailable. Check the models folder or choose another model."
                    .into(),
            );
        }
        if let Some((name, digest)) = &self.profile {
            let setup = runtime
                .native
                .store
                .library()?
                .remove(name)
                .ok_or("The saved configuration was removed. Choose a configuration again.")?;
            if fingerprint(&setup)? != *digest {
                return Err(
                    "The saved configuration changed. Review it again before launching.".into(),
                );
            }
            if let Some(id) = setup.prompt_id {
                runtime.check_prompt(
                    id,
                    &setup.chat.as_ref().ok_or("Missing Chat settings.")?["chat_system_prompt"],
                )?;
            }
            config.switch_chat(setup.chat.as_ref())?;
            config.current_profile = Some(name.clone());
            config.saved_settings = None;
            config.modified = false;
        }
        self.settings(&config.settings)
    }
}

#[derive(Default)]
pub(crate) struct LastLaunch {
    pub pending: Option<Snapshot>,
    pub summary: Option<Summary>,
    pub warning: Option<String>,
}

fn read(path: &Path) -> Result<Option<Vec<u8>>> {
    if !path.try_exists().map_err(|e| e.to_string())? && !path.is_symlink() {
        return Ok(None);
    }
    read_file(path, LIMIT).map(Some)
}

fn revision(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

impl LastLaunch {
    pub fn load(store: &Store) -> Self {
        let mut last = Self::default();
        match read(&store.environment.config.join(FILE)) {
            Ok(None) => {}
            Ok(Some(bytes)) => match serde_json::from_slice::<Snapshot>(&bytes) {
                Ok(snapshot) if snapshot.settings(&Settings::default()).is_ok() => {
                    last.update(snapshot, &bytes)
                }
                _ => {
                    last.warning =
                        Some("Invalid last launch file. Regular launch is still available.".into())
                }
            },
            Err(error) => last.warning = Some(error),
        }
        last
    }

    fn update(&mut self, snapshot: Snapshot, bytes: &[u8]) {
        self.summary = Some(Summary {
            model: snapshot.launch["model"].clone(),
            context: snapshot.launch["context"].clone(),
            device: snapshot.launch["device"].clone(),
            profile: snapshot.profile.map(|(name, _)| name),
            revision: revision(bytes),
        });
        self.warning = None;
    }

    fn unchanged(&self, store: &Store) -> Result<Option<Vec<u8>>> {
        let bytes = read(&store.environment.config.join(FILE))?;
        if bytes.as_deref().map(revision).as_ref() != self.summary.as_ref().map(|s| &s.revision) {
            return Err(CHANGED.into());
        }
        Ok(bytes)
    }

    pub fn get(&self, store: &Store, expected: &str) -> Result<Snapshot> {
        if self.summary.as_ref().is_none_or(|s| s.revision != expected) {
            return Err(CHANGED.into());
        }
        let bytes = self.unchanged(store)?.ok_or(CHANGED)?;
        serde_json::from_slice(&bytes).map_err(|_| CHANGED.into())
    }

    pub fn ready(&mut self, store: &Store) {
        if let Some(snapshot) = self.pending.take() {
            if let Err(error) = self.save(store, snapshot) {
                self.warning = Some(format!("Couldn’t save the last launch. {error}"));
            }
        }
    }

    fn save(&mut self, store: &Store, snapshot: Snapshot) -> Result<()> {
        let bytes = serde_json::to_vec(&snapshot).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err("Last launch file is too large.".into());
        }
        if self.unchanged(store)?.as_ref() != Some(&bytes) {
            write_atomic(&store.environment.config.join(FILE), &bytes)?;
        }
        self.update(snapshot, &bytes);
        Ok(())
    }
}
