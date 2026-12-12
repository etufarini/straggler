use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchRequest {
    items: Vec<Revision>,
    action: Action,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Revision {
    id: Uuid,
    updated_at: u64,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Action {
    StarChats {
        starred: bool,
    },
    Move {
        // Only explicit null requests detachment. A missing field is invalid.
        #[serde(deserialize_with = "Option::deserialize")]
        destination: Option<Uuid>,
    },
    DeleteChats {},
    StarProjects {
        starred: bool,
    },
    Archive {
        archived: bool,
    },
    DeleteProjects {
        members: Vec<Revision>,
        delete_chats: bool,
    },
}

const CHANGED: &str = "The selection changed. Review the items and try again.";

fn revisions(items: &[Revision]) -> Result<HashMap<Uuid, u64>> {
    let values: HashMap<_, _> = items
        .iter()
        .map(|item| (item.id, item.updated_at))
        .collect();
    if values.len() != items.len() {
        return Err("Duplicate selection identifier.".into());
    }
    Ok(values)
}

impl Runtime {
    pub fn apply_batch(&self, request: BatchRequest) -> Result<ProjectMutation> {
        let active = self.active.lock().map_err(|e| e.to_string())?;
        let mut result = self
            .projects
            .batch(&self.history, request, active.conversation_id)?;
        for id in result.deleted_conversation_ids.iter().flatten() {
            if let Err(error) = self.forget_file_tools(*id) {
                result.warning = Some(format!(
                    "{} Deletion succeeded but linked folder cleanup failed: {error}",
                    result.warning.as_deref().unwrap_or_default()
                ));
            }
        }
        Ok(result)
    }
}

impl Projects {
    pub(super) fn batch(
        &self,
        history: &History,
        request: BatchRequest,
        generating: Option<Uuid>,
    ) -> Result<ProjectMutation> {
        let _guard = self.writer.lock().map_err(|e| e.to_string())?;
        self.prepare(history)?;
        let selected = revisions(&request.items)?;
        if selected.is_empty() {
            return Err("Select at least one item.".into());
        }
        let mut plan = Plan::default();
        for item in &request.items {
            let id = item.id;
            let change = match &request.action {
                Action::StarChats { starred } => Change::ChatStar(id, *starred),
                Action::StarProjects { starred } => Change::ProjectStar(id, *starred),
                Action::Archive { archived } => Change::Archive(id, *archived),
                Action::Move { destination } => {
                    let chat = history.read_one(id)?;
                    if chat.updated_at != item.updated_at {
                        return Err(CHANGED.into());
                    }
                    Change::Move(id, chat.project_id, *destination)
                }
                Action::DeleteChats {} => {
                    let chat = history.read_one(id)?;
                    ensure_chat_idle(id, generating)?;
                    history.ensure_writable(&chat)?;
                    if item.updated_at != chat.updated_at {
                        return Err(CHANGED.into());
                    }
                    plan.deleted_chats.push(id);
                    continue;
                }
                Action::DeleteProjects { .. } => {
                    let project = self.read(id)?;
                    ensure_active(&project)?;
                    ensure_project_idle(history, id, generating)?;
                    if item.updated_at != project.updated_at {
                        return Err(CHANGED.into());
                    }
                    continue;
                }
            };
            change.apply(self, history, generating, &mut plan)?;
        }
        if let Action::DeleteProjects {
            members,
            delete_chats,
        } = request.action
        {
            let expected = revisions(&members)?;
            let chats: Vec<_> = history
                .list_unlocked()?
                .into_iter()
                .filter(|chat| chat.project_id.is_some_and(|id| selected.contains_key(&id)))
                .collect();
            if chats.len() != expected.len()
                || chats
                    .iter()
                    .any(|c| expected.get(&c.id) != Some(&c.updated_at))
            {
                return Err(CHANGED.into());
            }
            plan.delete_projects(selected.into_keys().collect(), chats, delete_chats);
        }
        let inverse = std::mem::take(&mut plan.inverse);
        let mut result = plan.commit(self, history, |path| fs::remove_dir_all(path))?;
        if !inverse.is_empty() {
            result.undo_token = Some(self.add_undo(UndoAction::Batch(inverse))?);
        }
        if let Some(ids) = result
            .deleted_project_ids
            .as_ref()
            .filter(|ids| !ids.is_empty())
        {
            self.undo
                .lock()
                .map_err(|e| e.to_string())?
                .retain(|_, entry| !ids.iter().any(|id| entry.action.affects_project(*id)));
        }
        Ok(result)
    }
}

// Store only the changed field for undo, so subsequent edits survive.
pub(super) enum Change {
    ChatStar(Uuid, bool),
    ProjectStar(Uuid, bool),
    Archive(Uuid, bool),
    Move(Uuid, Option<Uuid>, Option<Uuid>),
}

impl Change {
    pub(super) fn affects_project(&self, id: Uuid) -> bool {
        match self {
            Self::ProjectStar(project, _) | Self::Archive(project, _) => *project == id,
            Self::Move(_, from, to) => *from == Some(id) || *to == Some(id),
            Self::ChatStar(..) => false,
        }
    }
    pub(super) fn apply(
        &self,
        projects: &Projects,
        history: &History,
        generating: Option<Uuid>,
        plan: &mut Plan,
    ) -> Result<()> {
        match *self {
            Self::ChatStar(id, starred) => {
                ensure_chat_idle(id, generating)?;
                let mut chat = history.read_one(id)?;
                history.ensure_writable(&chat)?;
                if chat.starred.unwrap_or_default() != starred {
                    plan.inverse.push(Self::ChatStar(id, !starred));
                    chat.starred = Some(starred);
                    plan.chats.push(chat);
                }
            }
            Self::Move(id, from, to) => {
                ensure_chat_idle(id, generating)?;
                let mut chat = history.read_one(id)?;
                if chat.project_id != from {
                    return Err(CHANGED.into());
                }
                for project in [from, to].into_iter().flatten() {
                    ensure_active_at(&projects.directory, project)?;
                }
                if from != to {
                    plan.inverse.push(Self::Move(id, to, from));
                    change_membership(&mut chat, to);
                    plan.chats.push(chat);
                }
            }
            Self::ProjectStar(id, starred) => {
                let mut project = projects.read(id)?;
                ensure_active(&project)?;
                if project.starred != starred {
                    plan.inverse.push(Self::ProjectStar(id, !starred));
                    project.starred = starred;
                    project.updated_at = timestamp_millis();
                    plan.projects.push(project);
                }
            }
            Self::Archive(id, archived) => {
                let mut project = projects.read(id)?;
                ensure_project_idle(history, id, generating)?;
                if project.archived == archived {
                    return Err(CHANGED.into());
                }
                plan.inverse.push(Self::Archive(id, !archived));
                project.archived = archived;
                project.updated_at = timestamp_millis();
                plan.projects.push(project);
            }
        }
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct Plan {
    chats: Vec<Conversation>,
    projects: Vec<Project>,
    deleted_chats: Vec<Uuid>,
    deleted_projects: Vec<Uuid>,
    inverse: Vec<Change>,
}

impl Plan {
    pub(super) fn delete_projects(
        &mut self,
        ids: Vec<Uuid>,
        members: Vec<Conversation>,
        delete_chats: bool,
    ) {
        self.deleted_projects = ids;
        for mut chat in members {
            if delete_chats {
                self.deleted_chats.push(chat.id);
            } else {
                change_membership(&mut chat, None);
                self.chats.push(chat);
            }
        }
    }

    pub(super) fn commit(
        self,
        projects: &Projects,
        history: &History,
        cleanup: impl FnOnce(&Path) -> std::io::Result<()>,
    ) -> Result<ProjectMutation> {
        // Publish the recovery record after every original is safe and before
        // the first mutation. A missing record therefore means unused staging.
        let transaction = projects
            .directory
            .join(".transactions")
            .join(Uuid::new_v4().to_string());
        let backups = transaction.join("backups");
        let removed = transaction.join("removed");
        private_directory(&backups)?;
        private_directory(&removed)?;
        let mut journal = MutationJournal {
            project_id: None,
            removed_projects: self.deleted_projects,
            updated_projects: self.projects.iter().map(|p| p.id).collect(),
            conversations: self
                .chats
                .iter()
                .map(|c| c.id)
                .chain(self.deleted_chats.iter().copied())
                .collect(),
            delete_chats: !self.deleted_chats.is_empty(),
            committed: false,
            rolled_back: false,
        };
        for id in &journal.conversations {
            let bytes = fs::read(history.directory.join(format!("{id}.json")))
                .map_err(|e| format!("Cannot back up chat: {e}"))?;
            crate::files::write_atomic(&backups.join(format!("{id}.json")), &bytes)?;
        }
        for id in &journal.updated_projects {
            let bytes = fs::read(projects.directory.join(id.to_string()).join("project.json"))
                .map_err(|e| format!("Cannot back up project: {e}"))?;
            crate::files::write_atomic(&backups.join(format!("project-{id}.json")), &bytes)?;
        }
        let record = transaction.join("operation.json");
        write_json(&record, &journal)?;
        let result = (|| {
            for chat in &self.chats {
                history.write(chat, false)?;
            }
            for project in &self.projects {
                projects.write(project)?;
            }
            for id in &self.deleted_chats {
                let name = format!("{id}.json");
                fs::rename(history.directory.join(&name), removed.join(name))
                    .map_err(|e| format!("Cannot stage chat deletion: {e}"))?;
                let attachments = history.directory.join(id.to_string());
                if attachments.try_exists().map_err(|e| e.to_string())? {
                    fs::rename(attachments, removed.join(id.to_string()))
                        .map_err(|e| format!("Cannot stage chat attachments: {e}"))?;
                }
            }
            for id in &journal.removed_projects {
                fs::rename(
                    projects.directory.join(id.to_string()),
                    transaction.join(id.to_string()),
                )
                .map_err(|e| format!("Cannot stage project deletion: {e}"))?;
            }
            journal.committed = true;
            write_json(&record, &journal)
        })();
        if let Err(error) = result {
            rollback(
                &transaction,
                &projects.directory,
                &history.directory,
                &journal,
            )
            .map_err(|failure| {
                format!("{error} Recovery is required before storage can be used: {failure}")
            })?;
            return Err(format!("Previous data was restored: {error}"));
        }
        let warning = cleanup(&transaction).err().map(|e| {
            let operation = if journal.delete_chats || !journal.removed_projects.is_empty() {
                "The deletion"
            } else {
                "The change"
            };
            format!("{operation} was saved, but temporary copies could not be removed: {e}")
        });
        Ok(ProjectMutation {
            conversations: Some(self.chats),
            projects: Some(self.projects.into_iter().map(Into::into).collect()),
            deleted_conversation_ids: Some(self.deleted_chats),
            deleted_project_ids: Some(journal.removed_projects),
            warning,
            ..Default::default()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::Storage;
    use super::*;
    use serde_json::{json, Value};

    fn request(items: Value, action: Value) -> BatchRequest {
        serde_json::from_value(json!({"items":items,"action":action})).unwrap()
    }
    fn revision(chat: &Conversation) -> Value {
        json!({"id":chat.id,"updatedAt":chat.updated_at})
    }
    fn project_revision(project: &Project) -> Value {
        json!({"id":project.id,"updatedAt":project.updated_at})
    }

    #[test]
    fn invalid_or_busy_selection_never_deletes_the_first_chat() {
        let storage = Storage::new();
        let a = storage.chat(Some("private content"));
        let b = storage.chat(None);
        let delete = json!({"kind":"deleteChats"});
        for (items, active) in [
            (json!([]), None),
            (json!([revision(&a), revision(&a)]), None),
            (json!([revision(&a),{"id":b.id,"updatedAt":0}]), None),
            (json!([revision(&a), revision(&b)]), Some(b.id)),
            (
                json!([revision(&a),{"id":Uuid::new_v4(),"updatedAt":1}]),
                None,
            ),
        ] {
            let error = storage
                .projects
                .batch(&storage.history, request(items, delete.clone()), active)
                .unwrap_err();
            assert!(!error.contains("private content"));
            assert_eq!(storage.history.list().unwrap().len(), 2);
        }
        for invalid in [
            json!({"items":[{"id":"../invalid","updatedAt":1}],"action":delete}),
            json!({"items":[revision(&a)],"action":{"kind":"move"}}),
            json!({"items":[revision(&a)],"action":{"kind":"deleteChats","path":"outside"}}),
        ] {
            assert!(serde_json::from_value::<BatchRequest>(invalid).is_err());
        }
        let result = storage
            .projects
            .batch(
                &storage.history,
                request(json!([revision(&a), revision(&b)]), delete),
                None,
            )
            .unwrap();
        assert_eq!(result.deleted_conversation_ids.unwrap(), vec![a.id, b.id]);
        assert!(storage.history.list().unwrap().is_empty());
        assert!(result.undo_token.is_none());
    }

    #[test]
    fn moves_undo_as_one_and_preserve_later_edits() {
        let storage = Storage::new();
        let project = storage.create("Target");
        let a = storage.chat(Some("own"));
        let b = storage.chat(None);
        let items = json!([revision(&a), revision(&b)]);
        let result = storage
            .projects
            .batch(
                &storage.history,
                request(items, json!({"kind":"move","destination":project.id})),
                None,
            )
            .unwrap();
        let token = result.undo_token.unwrap();
        let mut edited = storage.history.read_one(a.id).unwrap();
        assert_eq!(edited.project_id, Some(project.id));
        edited.title = "Edited".into();
        storage.history.save(&edited).unwrap();
        assert!(storage
            .projects
            .undo(&storage.history, token, Some(b.id))
            .is_err());
        assert_eq!(
            storage.history.read_one(a.id).unwrap().project_id,
            Some(project.id)
        );
        storage
            .projects
            .undo(&storage.history, token, None)
            .unwrap();
        let restored = storage.history.read_one(a.id).unwrap();
        assert_eq!(restored.title, "Edited");
        assert_eq!(
            restored.options.unwrap().system_prompt.as_deref(),
            Some("own")
        );
        assert!(storage
            .history
            .list()
            .unwrap()
            .iter()
            .all(|chat| chat.project_id.is_none()));
    }

    #[test]
    fn archive_protects_members_and_group_undo_only_reverts_changed_stars() {
        let storage = Storage::new();
        let a = storage.create("A");
        let b = storage.create("B");
        let chat = storage.chat(None);
        storage
            .projects
            .move_chat(&storage.history, chat.id, Some(b.id), None)
            .unwrap();
        let items = json!([project_revision(&a), project_revision(&b)]);
        let archive = request(items.clone(), json!({"kind":"archive","archived":true}));
        let token = storage
            .projects
            .batch(&storage.history, archive, None)
            .unwrap()
            .undo_token
            .unwrap();
        let member = storage.history.read_one(chat.id).unwrap();
        assert!(storage
            .projects
            .batch(
                &storage.history,
                request(json!([revision(&member)]), json!({"kind":"deleteChats"})),
                None
            )
            .is_err());
        storage
            .projects
            .undo(&storage.history, token, None)
            .unwrap();
        let star = json!({"kind":"starProjects","starred":true});
        storage
            .projects
            .batch(
                &storage.history,
                request(json!([project_revision(&a)]), star.clone()),
                None,
            )
            .unwrap();
        let token = storage
            .projects
            .batch(&storage.history, request(items, star), None)
            .unwrap()
            .undo_token
            .unwrap();
        storage
            .projects
            .undo(&storage.history, token, None)
            .unwrap();
        assert!(storage.projects.read(a.id).unwrap().starred);
        assert!(!storage.projects.read(b.id).unwrap().starred);
    }

    #[test]
    fn delete_projects_requires_exact_confirmed_members_and_preserves_sources() {
        for delete in [false, true] {
            let storage = Storage::new();
            let a = storage.create("A");
            let b = storage.create("B");
            let chat = storage.chat(Some("own"));
            storage
                .projects
                .move_chat(&storage.history, chat.id, Some(b.id), None)
                .unwrap();
            let member = storage.history.read_one(chat.id).unwrap();
            let items = json!([project_revision(&a), project_revision(&b)]);
            let deletion = |members: Value| {
                request(
                    items.clone(),
                    json!({"kind":"deleteProjects","members":members,"deleteChats":delete}),
                )
            };
            assert!(storage
                .projects
                .batch(&storage.history, deletion(json!([])), None)
                .is_err());
            assert_eq!(storage.projects.list(&storage.history).unwrap().len(), 2);
            let dir = storage.history.directory.join(chat.id.to_string());
            private_directory(&dir).unwrap();
            fs::write(dir.join("copy"), "stored").unwrap();
            let result = storage
                .projects
                .batch(&storage.history, deletion(json!([revision(&member)])), None)
                .unwrap();
            assert_eq!(result.deleted_project_ids.unwrap().len(), 2);
            assert!(storage.projects.list(&storage.history).unwrap().is_empty());
            assert_eq!(dir.exists(), !delete);
            if delete {
                assert!(storage.history.list().unwrap().is_empty());
            } else {
                assert!(storage
                    .history
                    .read_one(chat.id)
                    .unwrap()
                    .project_id
                    .is_none());
            }
        }
    }

    #[test]
    fn failed_commit_restores_records_and_attachment_directories() {
        let storage = Storage::new();
        let a = storage.create("A");
        let mut b = storage.create("B");
        let chat = storage.chat(None);
        let dir = storage.history.directory.join(chat.id.to_string());
        private_directory(&dir).unwrap();
        fs::write(dir.join("copy"), "stored").unwrap();
        b.starred = true;
        // A missing second directory simulates failure after prior writes and renames.
        let plan = Plan {
            deleted_chats: vec![chat.id],
            projects: vec![b.clone()],
            deleted_projects: vec![a.id, Uuid::new_v4()],
            ..Default::default()
        };
        let error = plan
            .commit(&storage.projects, &storage.history, |path| {
                fs::remove_dir_all(path)
            })
            .unwrap_err();
        assert!(error.contains("Previous data was restored"));
        assert_eq!(storage.projects.read(a.id).unwrap().name, "A");
        assert!(!storage.projects.read(b.id).unwrap().starred);
        assert_eq!(storage.history.read_one(chat.id).unwrap().id, chat.id);
        assert_eq!(fs::read_to_string(dir.join("copy")).unwrap(), "stored");
    }
}
