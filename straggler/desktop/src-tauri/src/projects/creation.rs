use super::*;

// Only fresh records are staged. Before the marker, recovery discards staging.
// After it, recovery finishes publishing without ever replacing another record.
#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Creation {
    chats: Vec<Uuid>,
    #[serde(default)]
    attachments: Vec<Uuid>,
    project: Option<Uuid>,
}

impl Creation {
    fn commit(&self, stage: tempfile::TempDir, history: &History) -> Result<()> {
        write_json(&stage.path().join("creation.json"), self)?;
        self.finish(
            &stage.keep(),
            &history.directory,
            &history.project_directory()?,
        )
    }

    pub(super) fn finish(&self, stage: &Path, history: &Path, projects: &Path) -> Result<()> {
        if let Some(id) = self.project {
            publish(&stage.join("project"), &projects.join(id.to_string()))?;
        }
        for id in &self.attachments {
            publish(&stage.join(id.to_string()), &history.join(id.to_string()))?;
        }
        for id in &self.chats {
            let name = format!("{id}.json");
            publish(&stage.join(&name), &history.join(name))?;
        }
        fs::remove_dir_all(stage).map_err(|e| format!("Cannot clean up staged records: {e}"))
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

    fn duplicate(
        &self,
        history: &History,
        id: Uuid,
        generating: Option<Uuid>,
    ) -> Result<ProjectMutation> {
        let _guard = self.writer.lock().map_err(|e| e.to_string())?;
        self.prepare(history)?;
        ensure_project_idle(history, id, generating)?;
        let mut project = self.read(id)?;
        ensure_active(&project)?;
        let names: HashSet<_> = self
            .list_unlocked()?
            .into_iter()
            .map(|p| p.name.to_lowercase())
            .collect();
        for index in 1.. {
            let suffix = if index == 1 {
                " (copy)".into()
            } else {
                format!(" (copy {index})")
            };
            let prefix: String = project.name.chars().take(80 - suffix.len()).collect();
            let name = format!("{}{suffix}", prefix.trim_end());
            if !names.contains(&name.to_lowercase()) {
                project.name = name;
                break;
            }
        }
        project.id = Uuid::new_v4();
        project.starred = false;
        project.created_at = timestamp_millis();
        project.updated_at = project.created_at;
        validate(&project)?;
        let stage = self.creation_stage()?;
        let root = stage.path().join("project");
        private_directory(&root.join("files"))?;
        write_json(&root.join("project.json"), &project)?;
        for file in &project.files {
            crate::files::write_atomic(
                &root.join("files").join(format!("{}.txt", file.id)),
                file.text.as_bytes(),
            )?;
        }
        let mut chats: Vec<_> = history
            .list_unlocked()?
            .into_iter()
            .filter(|chat| chat.project_id == Some(id))
            .collect();
        let ids: HashMap<_, _> = chats.iter().map(|chat| (chat.id, Uuid::new_v4())).collect();
        let staged = History::new(stage.path().to_owned())?;
        let mut creation = Creation {
            project: Some(project.id),
            ..Default::default()
        };
        for chat in &mut chats {
            let original = chat.id;
            chat.id = ids[&original];
            chat.project_id = Some(project.id);
            chat.branched_from = chat.branched_from.take().and_then(|mut origin| {
                origin.conversation_id = *ids.get(&origin.conversation_id)?;
                Some(origin)
            });
            for message in &mut chat.messages {
                for passage in message.project_sources.iter_mut().flatten() {
                    if passage.project_id == Some(id) {
                        passage.project_id = Some(project.id);
                    }
                }
                for passage in message.attachment_sources.iter_mut().flatten() {
                    if passage.conversation_id == Some(original) {
                        passage.conversation_id = Some(chat.id);
                    }
                }
            }
            staged.copy_chat(history, original, chat)?;
            creation.chats.push(chat.id);
            if !chat.attachments.is_empty() {
                creation.attachments.push(chat.id);
            }
        }
        creation.commit(stage, history)?;
        Ok(ProjectMutation {
            project: Some(project.into()),
            conversations: Some(chats),
            ..Default::default()
        })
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

impl Runtime {
    pub fn duplicate_project(&self, id: Uuid) -> Result<ProjectMutation> {
        let active = self.active.lock().map_err(|e| e.to_string())?;
        self.projects
            .duplicate(&self.history, id, active.conversation_id)
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::Storage;
    use super::*;

    #[test]
    fn project_copies_own_all_stored_files_and_fail_before_publishing() {
        let store = Storage::new();
        let project = store.create("Work");
        let file = store.history.directory.join("notes.txt");
        fs::write(&file, "Saved notes").unwrap();
        let history = &store.history;
        let projects = &store.projects;
        projects.add_file(history, project.id, &file, 4).unwrap();
        let chat = history.add_attachment(store.chat(None).id, &file).unwrap();
        projects
            .move_chat(history, chat.id, Some(project.id), None)
            .unwrap();
        assert!(projects
            .duplicate(history, project.id, Some(chat.id))
            .is_err());
        let copy = projects.duplicate(history, project.id, None).unwrap();
        let copied = copy.project.unwrap().project;
        let member = &copy.conversations.unwrap()[0];
        assert_eq!(member.project_id, Some(copied.id));
        assert_ne!(member.id, chat.id);
        fs::remove_file(history.original_path(chat.id, &chat.attachments[0])).unwrap();
        assert!(projects.duplicate(history, project.id, None).is_err());
        assert_eq!(projects.list_unlocked().unwrap().len(), 2);
        assert_eq!(history.list().unwrap().len(), 2);
        assert_eq!(
            fs::read_to_string(history.original_path(member.id, &member.attachments[0])).unwrap(),
            "Saved notes"
        );
        assert_eq!(
            projects.read(copied.id).unwrap().files[0].text.trim(),
            "Saved notes"
        );
    }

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
            ..Default::default()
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
