//! Bot inputs are grants from a native picker. The renderer never supplies a path.
mod actions;
mod inference;
mod knowledge;
mod model;
mod online;
mod overview;
mod report;
mod review;
mod runner;
mod sources;
mod store;
mod table;
mod tags;

use crate::{files::timestamp_millis, Result, Runtime};
pub use actions::Action;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sources::Source;
use std::{collections::BTreeMap, path::PathBuf};
pub(crate) use store::Store;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const REBUILD_STOPPED: &str = "Stopped. Previous results were kept.";
const STOPPED: &str = "Stopped. Completed results were kept.";
const INTERRUPTED: &str = "Run interrupted. Completed results were kept.";
const FOLDER_UNAVAILABLE: &str =
    "Folder unavailable. Choose the folder again. Previous results were kept.";
const FOLDER_CHANGED: &str = "The folder changed. Choose it again. Previous results were kept.";

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(tag = "mode", rename_all = "lowercase", deny_unknown_fields)]
enum Schedule {
    Manual,
    Hours { hours: u8 },
    Days { days: Vec<u8>, time: String },
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Custom,
    Brain,
    Paper,
    Invoice,
    Contract,
    Privacy,
    Security,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    id: Option<Uuid>,
    name: String,
    task: String,
    kind: Kind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    icon: Option<Kind>,
    source: Option<Uuid>,
    enhanced: Option<bool>,
    references: Option<Vec<knowledge::Selection>>,
    online: Option<online::Online>,
    schedule: Schedule,
    notes: bool,
    reasoning: Option<String>,
    effort: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
struct Row {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    id: Uuid,
    name: String,
    status: String,
    reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    failure: Option<String>,
    answer: String,
    quote: String,
    location: String,
    groups: Vec<String>,
    values: BTreeMap<String, String>,
    badge: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    references: Vec<String>,
    #[serde(
        default,
        rename = "reviewSeen",
        skip_serializing_if = "std::ops::Not::not"
    )]
    review_seen: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    version: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    original: Option<review::ResultText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    previous: Option<review::ResultText>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Record {
    path: String,
    hash: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    context_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    knowledge_hash: Option<String>,
    #[serde(default)]
    incomplete: bool,
    row: Row,
}
#[derive(Clone, Serialize, Deserialize)]
struct Bot {
    id: Uuid,
    name: String,
    task: String,
    kind: Kind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    icon: Option<Kind>,
    source: Option<Source>,
    #[serde(default)]
    references: Vec<knowledge::Reference>,
    #[serde(default)]
    enhanced: Option<bool>,
    #[serde(default)]
    search_used: String,
    #[serde(default)]
    skipped_references: usize,
    #[serde(default)]
    online: online::Online,
    #[serde(default)]
    cache: online::Cache,
    schedule: Schedule,
    notes: bool,
    reasoning: Option<String>,
    effort: Option<String>,
    model: String,
    rows: Vec<Record>,
    hidden: Vec<[Uuid; 2]>,
    view: Option<String>,
    #[serde(default)]
    columns: Option<Vec<String>>,
    last: u64,
    next: u64,
    changes: String,
    issue: String,
    stale: bool,
    #[serde(default)]
    aliases: BTreeMap<String, String>,
    #[serde(default)]
    suggestions: Vec<[String; 2]>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    comparison_pending: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    dismissed: Vec<[String; 2]>,
    #[serde(default)]
    report: report::Report,
    note_hashes: BTreeMap<String, String>,
}
impl Bot {
    fn due(&self, now: u64) -> bool {
        self.schedule != Schedule::Manual && self.next != 0 && self.next <= now && !self.stale
    }
    fn public(&self) -> Value {
        // Saved issues are plain text. Only recognize exact diagnostics owned here.
        let issue_kind = match self.issue.as_str() {
            REBUILD_STOPPED => Some("rebuildStopped"),
            STOPPED | INTERRUPTED => Some("stopped"),
            FOLDER_UNAVAILABLE | FOLDER_CHANGED => Some("source"),
            _ => None,
        };
        json!({
            "comparisonPending":self.comparison_pending, "overview":self.overview(), "report":self.public_report(), "next":self.next, "issueKind":issue_kind,
            "id":self.id, "name":self.name, "task":self.task, "kind":self.kind, "icon":self.icon,
            "online":self.online,"knowledgeStatus":self.cache.public(),
            "references":self.references.iter().map(knowledge::Reference::public).collect::<Vec<_>>(), "skippedReferences":self.skipped_references,"enhanced":self.enhanced,"searchUsed":self.search_used,
            "source":self.source.as_ref().map(Source::label),
            "reasoning":self.reasoning,"effort":self.effort,"schedule":self.schedule, "notes":self.notes, "model":self.model,
            "rows":self.rows.iter().map(|r|&r.row).collect::<Vec<_>>(),
            "dismissed":self.dismissed,"suggestions":self.suggestions,"columns":self.columns, "hidden":self.hidden, "view":self.view, "last":self.last,
            "changes":self.changes, "issue":self.issue, "stale":self.stale
        })
    }
}

struct Job {
    cloud: Option<crate::cloud::ActiveCloud>,
    scheduled: bool,
    network: bool,
    report_only: bool,
    started: std::time::Instant,
    all: bool,
    stage: String,
    id: Uuid,
    paused: bool,
    stop: bool,
    token: CancellationToken,
    done: usize,
    total: usize,
    waiting: bool,
}
#[derive(Default)]
struct State {
    bots: Option<Vec<Bot>>,
    picks: BTreeMap<Uuid, Source>,
    job: Option<Job>,
    // Full runs publish checkpoints to readers without replacing the committed bot.
    preview: Option<Bot>,
    revision: u64,
}
impl State {
    fn visible<'a>(&'a self, bot: &'a Bot) -> &'a Bot {
        self.preview
            .as_ref()
            .filter(|p| p.id == bot.id)
            .unwrap_or(bot)
    }
    fn find(&self, id: Uuid) -> Result<&Bot> {
        self.bots
            .as_ref()
            .unwrap()
            .iter()
            .find(|b| b.id == id)
            .map(|bot| self.visible(bot))
            .ok_or("Bot not found.".into())
    }
    fn draft(&self, d: Draft) -> Result<Bot> {
        if d.name.trim().is_empty()
            || d.name.chars().count() > 100
            || d.task.trim().is_empty()
            || d.task.len() > 8192
        {
            return Err("Enter a name and a task of up to 8 KB.".into());
        }
        let mut bot = match d.id {
            Some(id) => self.find(id)?.clone(),
            None => Bot {
                id: Uuid::new_v4(),
                name: String::new(),
                task: String::new(),
                kind: d.kind.clone(),
                icon: None,
                source: None,
                references: vec![],
                skipped_references: 0,
                enhanced: None,
                search_used: String::new(),
                online: Default::default(),
                cache: Default::default(),
                schedule: Schedule::Manual,
                notes: false,
                reasoning: None,
                effort: None,
                model: String::new(),
                rows: vec![],
                hidden: vec![],
                view: None,
                columns: None,
                last: 0,
                next: 0,
                changes: String::new(),
                issue: String::new(),
                stale: false,
                aliases: BTreeMap::new(),
                suggestions: vec![],
                comparison_pending: false,
                dismissed: vec![],
                report: report::Report::default(),
                note_hashes: BTreeMap::new(),
            },
        };
        if bot.kind != d.kind {
            return Err("The bot type cannot change.".into());
        }
        if let Some(key) = d.source {
            let source = self
                .picks
                .get(&key)
                .ok_or("Choose the files again.")?
                .clone();
            if bot.source.as_ref() != Some(&source) {
                bot.rows.clear();
                bot.hidden.clear();
                bot.note_hashes.clear();
                bot.report = report::Report::default();
                bot.aliases.clear();
                bot.dismissed.clear();
                bot.suggestions.clear();
                bot.comparison_pending = false;
                bot.last = 0;
                bot.changes.clear();
                bot.stale = false;
            }
            bot.source = Some(source);
            bot.issue.clear();
        }
        if let Some(online) = d.online {
            bot.configure_online(online)?;
        }
        bot.enhanced = d.enhanced;
        if let Some(selected) = d.references {
            bot.references = self.references(&bot, selected)?;
        }
        let folder = bot.source.as_ref().is_some_and(Source::folder);
        if !folder && d.schedule != Schedule::Manual {
            return Err("Only folders can be scheduled.".into());
        }
        if d.notes && (!folder || d.kind != Kind::Brain) {
            return Err("Notes need a Second Brain folder.".into());
        }
        if bot.schedule != d.schedule {
            bot.next = d.schedule.next(timestamp_millis())?
        }
        bot.stale |= (!bot.rows.is_empty() && bot.task != d.task)
            || (!bot.notes && d.notes && !bot.rows.is_empty());
        if bot.kind == Kind::Custom {
            bot.icon = d.icon;
        }
        bot.name = d.name;
        bot.task = d.task;
        bot.schedule = d.schedule;
        if d.reasoning
            .as_deref()
            .is_some_and(|v| !matches!(v, "on" | "off" | "auto"))
            || d.effort
                .as_deref()
                .is_some_and(|v| !crate::model::valid_effort(v))
        {
            return Err("Choose a valid reasoning mode and effort.".into());
        }
        bot.reasoning = d.reasoning;
        bot.effort = d.effort;
        bot.notes = d.notes;
        Ok(bot)
    }
}

#[cfg(test)]
mod icon_tests {
    use super::*;
    #[test]
    fn custom_icons_are_optional_and_do_not_change_the_bot_type() {
        let mut input = json!({"name":"Example","task":"Read","kind":"custom","schedule":{"mode":"manual"},"notes":false});
        let state = State::default();
        let draft = |value: Value| serde_json::from_value::<Draft>(value);
        let old = state.draft(draft(input.clone()).unwrap()).unwrap();
        assert!(serde_json::to_value(old).unwrap().get("icon").is_none());
        input["icon"] = json!("paper");
        let bot = state.draft(draft(input.clone()).unwrap()).unwrap();
        let saved: Bot = serde_json::from_value(serde_json::to_value(bot).unwrap()).unwrap();
        assert_eq!(saved.public()["icon"], "paper");
        assert_eq!(saved.kind, Kind::Custom);
        input["icon"] = json!("../unknown");
        assert!(draft(input).is_err());
    }
}
