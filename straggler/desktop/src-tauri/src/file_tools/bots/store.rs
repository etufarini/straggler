use super::*;
use crate::files::write_atomic;
use std::{
    fs,
    sync::{Mutex, MutexGuard},
};

pub(crate) struct Store {
    directory: PathBuf,
    state: Mutex<State>,
}
impl Store {
    pub(crate) fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            state: Mutex::default(),
        }
    }
    pub(super) fn lock(&self) -> Result<MutexGuard<'_, State>> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Bot storage is unavailable.")?;
        if state.bots.is_none() {
            let mut bots = Vec::new();
            if self.directory.try_exists().map_err(|e| e.to_string())? {
                let metadata = fs::symlink_metadata(&self.directory).map_err(|e| e.to_string())?;
                if !metadata.is_dir() {
                    return Err("Bot storage must be a local directory.".into());
                }
                for item in fs::read_dir(&self.directory).map_err(|e| e.to_string())? {
                    let file = item.map_err(|e| e.to_string())?;
                    if file.path().extension().is_none_or(|e| e != "json") {
                        continue;
                    }
                    if !file.file_type().map_err(|e| e.to_string())?.is_file() {
                        return Err("Invalid bot storage entry.".into());
                    }
                    let mut bot: Bot =
                        serde_json::from_slice(&fs::read(file.path()).map_err(|e| e.to_string())?)
                            .map_err(|e| format!("Cannot load bot: {e}"))?;
                    if let Some(message) = bot.issue.strip_prefix("Tag comparison: ") {
                        bot.comparison_pending = true;
                        bot.issue = message
                            .split_once(" Index: ")
                            .map(|(_, reason)| format!("Index: {reason}"))
                            .unwrap_or_default();
                    }
                    if file.path() != self.path(bot.id) {
                        return Err("Bot identifier mismatch.".into());
                    }
                    if let Some(source) = &bot.source {
                        source.validate()?;
                    }
                    bot.configure_online(bot.online.clone())?;
                    for reference in &bot.references {
                        reference.validate()?;
                    }
                    if bot.notes
                        && (bot.kind != Kind::Brain
                            || !bot.source.as_ref().is_some_and(Source::folder))
                    {
                        return Err("Invalid note permission.".into());
                    }
                    if bot.schedule != Schedule::Manual
                        && !bot.source.as_ref().is_some_and(Source::folder)
                    {
                        return Err("Invalid bot schedule.".into());
                    }
                    bot.schedule.next(timestamp_millis())?;
                    // Older results stored technical errors only as English messages.
                    for record in &mut bot.rows {
                        let row = &mut record.row;
                        if row.status == "Needs review" && row.failure.is_none() {
                            if record.incomplete {
                                row.failure = Some("Processing interrupted.".into());
                            } else if let Some(reason) = [
                                "The model gave no answer.",
                                "The original passage could not be verified.",
                                "The model returned invalid JSON.",
                                "The model returned unexpected result types.",
                                "Model output was cut short.",
                                "The local model did not respond.",
                                "Incomplete local response.",
                                "Missing local answer.",
                                "Invalid local response.",
                                "Local response exceeded the size limit.",
                                "Could not combine all parts.",
                                "Local model returned HTTP ",
                            ]
                            .into_iter()
                            .find(|msg| row.reason.starts_with(msg))
                            {
                                row.failure = Some(reason.trim().to_owned());
                            }
                        }
                    }
                    bot.normalize_tags();
                    bots.push(bot);
                }
            }
            bots.sort_by_key(|b| b.id);
            state.bots = Some(bots);
        }
        Ok(state)
    }
    pub(super) fn delete(&self, state: &mut State, id: Uuid) -> Result<()> {
        state.find(id)?;
        if state.job.as_ref().is_some_and(|j| j.id == id) {
            return Err("Stop this run before deleting the bot.".into());
        }
        fs::remove_file(self.path(id)).map_err(|e| e.to_string())?;
        state.bots.as_mut().unwrap().retain(|b| b.id != id);
        state.revision += 1;
        Ok(())
    }

    fn path(&self, id: Uuid) -> PathBuf {
        self.directory.join(format!("{id}.json"))
    }
    pub(super) fn save(&self, state: &mut State, bot: Bot) -> Result<()> {
        if state.preview.as_ref().is_some_and(|p| p.id == bot.id) {
            state.preview = Some(bot);
            state.revision += 1;
            return Ok(());
        }
        fs::create_dir_all(&self.directory).map_err(|e| e.to_string())?;
        if !fs::symlink_metadata(&self.directory)
            .map_err(|e| e.to_string())?
            .is_dir()
        {
            return Err("Cannot write to redirected bot storage.".into());
        }
        write_atomic(
            &self.path(bot.id),
            &serde_json::to_vec(&bot).map_err(|e| e.to_string())?,
        )?;
        let bots = state.bots.as_mut().unwrap();
        if let Some(old) = bots.iter_mut().find(|b| b.id == bot.id) {
            *old = bot
        } else {
            bots.push(bot)
        }
        state.revision += 1;
        Ok(())
    }
    // Switching to cloud stops the owned server. Serialize that transition with job admission.
    pub(crate) fn switch_to_cloud(&self, switch: impl FnOnce() -> Result<()>) -> Result<()> {
        let state = self.state.lock().map_err(|e| e.to_string())?;
        if state.job.as_ref().is_some_and(|job| job.cloud.is_none()) {
            return Err(
                "Wait for the local bot run to finish or stop it before switching models.".into(),
            );
        }
        switch()
    }

    pub(crate) fn interrupt(&self, stop: bool) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(job) = state.job.as_mut() {
                job.stop |= stop;
                job.token.cancel()
            }
        }
    }
}
