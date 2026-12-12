use super::*;

// Only fresh records are staged. Before the marker, recovery discards staging.
// After it, recovery finishes publishing without ever replacing another record.
#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Creation {
    chats: Vec<Uuid>,
}

impl Creation {
    fn commit(&self, stage: tempfile::TempDir, history: &History) -> Result<()> {
        write_json(&stage.path().join("creation.json"), self)?;
        self.finish(&stage.keep(), &history.directory)
    }

    pub(super) fn finish(&self, stage: &Path, history: &Path) -> Result<()> {
        for id in &self.chats {
            let name = format!("{id}.json");
            publish(&stage.join(&name), &history.join(name))?;
        }
        fs::remove_dir_all(stage).map_err(|e| format!("Cannot clean up imported chats: {e}"))
    }
}

fn publish(source: &Path, destination: &Path) -> Result<()> {
    match source.symlink_metadata() {
        Ok(meta) if meta.is_symlink() => Err("Invalid staged link.".into()),
        Ok(_) => crate::platform::rename_directory_exclusive(source, destination).map_err(|e| {
            format!("Cannot publish new records. Recovery will resume on the next read: {e}")
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && destination.exists() => Ok(()),
        Err(e) => Err(format!("Cannot inspect staged record: {e}")),
    }
}

impl Projects {
    fn creation_stage(&self) -> Result<tempfile::TempDir> {
        let transactions = self.directory.join(".transactions");
        private_directory(&transactions)?;
        tempfile::tempdir_in(transactions).map_err(|e| e.to_string())
    }

    pub fn import_chats(
        &self,
        history: &History,
        mut chats: Vec<Conversation>,
    ) -> Result<Vec<Conversation>> {
        let _guard = self.writer.lock().map_err(|e| e.to_string())?;
        self.prepare(history)?;
        if chats.is_empty() {
            return Err("No chats to import.".into());
        }
        let stage = self.creation_stage()?;
        let staged = History::new(stage.path().to_owned())?;
        let mut creation = Creation::default();
        for chat in &mut chats {
            if chat.project_id.is_some() || !chat.attachments.is_empty() {
                return Err("Chat JSON cannot attach files or assign projects.".into());
            }
            chat.id = Uuid::new_v4();
            staged.create(chat)?;
            creation.chats.push(chat.id);
        }
        creation.commit(stage, history)?;
        Ok(chats)
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::Storage;
    use super::*;

    #[test]
    fn imports_create_new_records_only_after_full_validation() {
        let store = Storage::new();
        let original = store.chat(None);
        let mut invalid = original.clone();
        invalid.title.clear();
        let import = |second| {
            store
                .projects
                .import_chats(&store.history, vec![original.clone(), second])
        };
        assert!(import(invalid).is_err());
        assert_eq!(store.history.list().unwrap().len(), 1);
        let copies = import(original.clone()).unwrap();
        assert_ne!(copies[0].id, copies[1].id);
        assert_eq!(store.history.list().unwrap().len(), 3);
    }

    #[test]
    fn interrupted_creation_resumes_without_overwriting_existing_chats() {
        let store = Storage::new();
        let original = store.chat(None);
        let stage = store.projects.creation_stage().unwrap();
        let staged = History::new(stage.path().to_owned()).unwrap();
        let mut next = original.clone();
        next.id = Uuid::new_v4();
        staged.create(&next).unwrap();
        let creation = Creation {
            chats: vec![original.id, next.id],
        };
        write_json(&stage.path().join("creation.json"), &creation).unwrap();
        let stage = stage.keep();
        staged.create(&original).unwrap();
        assert!(store.history.list().is_err());
        fs::remove_file(stage.join(format!("{}.json", original.id))).unwrap();
        assert_eq!(store.history.list().unwrap().len(), 2);
        assert!(!stage.exists());
    }
}
