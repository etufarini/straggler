use super::*;
use zip::{write::SimpleFileOptions, ZipWriter};

impl Runtime {
    pub fn export_project(&self, id: Uuid, path: &Path) -> Result<()> {
        let active = self.active.lock().map_err(|e| e.to_string())?;
        self.projects
            .export(&self.history, id, path, active.conversation_id)
    }
}

impl Projects {
    fn export(
        &self,
        history: &History,
        id: Uuid,
        path: &Path,
        generating: Option<Uuid>,
    ) -> Result<()> {
        let _guard = self.writer.lock().map_err(|e| e.to_string())?;
        self.prepare(history)?;
        ensure_project_idle(history, id, generating)?;
        let project = self.read(id)?;
        let chats = project_members(history, id)?;
        let parent = path
            .parent()
            .ok_or("Choose a destination folder.")?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        for directory in [&self.directory, &history.directory] {
            if parent.starts_with(directory.canonicalize().map_err(|e| e.to_string())?) {
                return Err("Choose a location outside chat and project storage.".into());
            }
        }
        crate::files::write_export(path, |file| {
            let mut archive = ZipWriter::new(file);
            let mut add = |name: String, bytes: &[u8]| -> Result<()> {
                archive
                    .start_file(name, SimpleFileOptions::default())
                    .map_err(|e| format!("Cannot create ZIP entry: {e}"))?;
                archive
                    .write_all(bytes)
                    .map_err(|e| format!("Cannot write ZIP entry: {e}"))
            };
            let manifest = serde_json::json!({"format":"straggler/project","version":1,"project":project,"chats":chats.iter().map(|chat|chat.id).collect::<Vec<_>>()});
            add(
                "manifest.json".into(),
                &serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?,
            )?;
            // Names supplied by users stay in JSON. Only validated IDs and extensions become paths.
            for file in &project.files {
                add(format!("files/{}.txt", file.id), file.text.as_bytes())?;
            }
            for chat in &chats {
                add(
                    format!("chats/{}.json", chat.id),
                    &serde_json::to_vec_pretty(chat).map_err(|e| e.to_string())?,
                )?;
                for attachment in &chat.attachments {
                    let bytes = history.read_original(chat.id, attachment)?;
                    add(
                        format!(
                            "attachments/{}/{}.{}",
                            chat.id, attachment.id, attachment.extension
                        ),
                        &bytes,
                    )?;
                }
            }
            archive
                .finish()
                .map_err(|e| format!("Cannot finish project ZIP: {e}"))?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::Storage;
    use super::*;
    use std::io::Read;

    #[test]
    fn zip_only_contains_saved_members_and_keeps_previous_export_on_failure() {
        let store = Storage::new();
        let history = &store.history;
        let projects = &store.projects;
        let project = store.create("Work");
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("notes.txt");
        fs::write(&file, "Sample notes").unwrap();
        projects.add_file(history, project.id, &file, 4).unwrap();
        let chat = history.add_attachment(store.chat(None).id, &file).unwrap();
        projects
            .move_chat(history, chat.id, Some(project.id), None)
            .unwrap();
        let other = store.chat(None);
        let destination = dir.path().join("archive.zip");
        let export = || projects.export(history, project.id, &destination, None);
        assert!(projects
            .export(history, project.id, &destination, Some(chat.id))
            .is_err());
        assert!(projects
            .export(
                history,
                project.id,
                &history.directory.join("bad.zip"),
                None
            )
            .is_err());
        export().unwrap();
        let bytes = fs::read(&destination).unwrap();
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        assert_eq!(archive.len(), 4);
        assert!(archive
            .by_name(&format!("chats/{}.json", other.id))
            .is_err());
        let manifest: serde_json::Value =
            serde_json::from_reader(archive.by_name("manifest.json").unwrap()).unwrap();
        assert_eq!(manifest["project"]["name"], "Work");
        assert_eq!(manifest["chats"][0], chat.id.to_string());
        let attachment = &chat.attachments[0];
        let mut content = String::new();
        archive
            .by_name(&format!("attachments/{}/{}.txt", chat.id, attachment.id))
            .unwrap()
            .read_to_string(&mut content)
            .unwrap();
        assert_eq!(content, "Sample notes");
        let original = history.original_path(chat.id, attachment);
        fs::write(&original, "Sample notes with extra bytes").unwrap();
        assert!(export().unwrap_err().contains("size has changed"));
        assert_eq!(fs::read(&destination).unwrap(), bytes);
        fs::remove_file(&original).unwrap();
        std::os::unix::fs::symlink(&file, original).unwrap();
        assert!(export().is_err());
        assert_eq!(fs::read(&destination).unwrap(), bytes);
    }
}
