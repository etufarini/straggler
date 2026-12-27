//! Bot inputs are grants from a native picker. The renderer never supplies a path.
mod inference;
mod overview;
mod report;
mod runner;
mod sources;
mod table;
mod tags;
use crate::{
    files::{timestamp_millis, write_atomic},
    Result, Runtime,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sources::Source;
use std::{
    collections::BTreeMap,
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};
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
    source: Option<Uuid>,
    schedule: Schedule,
    notes: bool,
    reasoning: Option<String>,
    effort: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
struct Row {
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
    #[serde(
        default,
        rename = "reviewSeen",
        skip_serializing_if = "std::ops::Not::not"
    )]
    review_seen: bool,
}
#[derive(Clone, Serialize, Deserialize)]
struct Record {
    path: String,
    hash: String,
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
    source: Option<Source>,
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
            "id":self.id, "name":self.name, "task":self.task, "kind":self.kind,
            "source":self.source.as_ref().map(Source::label),
            "reasoning":self.reasoning,"effort":self.effort,"schedule":self.schedule, "notes":self.notes, "model":self.model,
            "rows":self.rows.iter().map(|r|&r.row).collect::<Vec<_>>(),
            "dismissed":self.dismissed,"suggestions":self.suggestions,"columns":self.columns, "hidden":self.hidden, "view":self.view, "last":self.last,
            "changes":self.changes, "issue":self.issue, "stale":self.stale
        })
    }
}

struct Job {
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
    fn lock(&self) -> Result<MutexGuard<'_, State>> {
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
    fn path(&self, id: Uuid) -> PathBuf {
        self.directory.join(format!("{id}.json"))
    }
    fn save(&self, state: &mut State, bot: Bot) -> Result<()> {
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
    pub(crate) fn interrupt(&self, stop: bool) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(job) = state.job.as_mut() {
                job.stop |= stop;
                job.token.cancel()
            }
        }
    }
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
                source: None,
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

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    List {
        revision: Option<u64>,
    },
    Save {
        draft: Draft,
    },
    Delete {
        id: Uuid,
    },
    Summarize {
        id: Uuid,
    },
    Retry {
        id: Uuid,
    },
    Run {
        id: Uuid,
        all: bool,
    },
    #[serde(skip)]
    Tick,
    Samples {
        id: Option<Uuid>,
        source: Option<Uuid>,
        security: bool,
        privacy: bool,
    },
    Suggestion {
        id: Uuid,
        pair: [String; 2],
        restore: bool,
    },
    Overview {
        id: Uuid,
    },
    MergeTags {
        id: Uuid,
        from: String,
        into: String,
    },
    Columns {
        id: Uuid,
        columns: Option<Vec<String>>,
    },
    Try {
        draft: Draft,
        sample: Option<String>,
    },
    Pause {
        id: Uuid,
        paused: bool,
    },
    Stop {
        id: Uuid,
    },
    Seen {
        id: Uuid,
        file: Uuid,
    },
    Hide {
        id: Uuid,
        pair: [Uuid; 2],
    },
    Restore {
        id: Uuid,
        pair: [Uuid; 2],
    },
    RestoreAll {
        id: Uuid,
    },
    View {
        id: Uuid,
        graph: bool,
    },
    Open {
        id: Uuid,
        file: Uuid,
    },
    Chat {
        id: Uuid,
        file: Uuid,
    },
}
impl Runtime {
    // Keep scheduled work independent of webview timer throttling. Check capabilities
    // only for a due bot and leave its due time unchanged while the server is unavailable.
    pub async fn scheduled_bot(&self) -> Result<()> {
        {
            let state = self.bots.lock()?;
            let now = timestamp_millis();
            if state.job.is_some()
                || !state
                    .bots
                    .as_ref()
                    .unwrap()
                    .iter()
                    .any(|b| b.due(now) || b.refresh_due(now))
            {
                return Ok(());
            }
        }
        if self.bot_model().await.is_ok() {
            self.bot_action(Action::Tick).await?;
        }
        Ok(())
    }
    pub async fn bot_action(&self, action: Action) -> Result<Value> {
        use Action::*;
        let mut report_only = matches!(action, Summarize { .. });
        let retry = matches!(action, Retry { .. });
        let sample = match &action {
            Try { sample, .. } => sample.clone(),
            _ => None,
        };
        let (bot, all, trial) = {
            let mut state = self.bots.lock()?;
            let (mut bot, all, trial) = match action {
                List { revision } => {
                    let job = state.job.as_ref().map(|j|json!({
                        "id":j.id, "reportOnly":j.report_only, "paused":j.paused,"done":j.done, "total":j.total, "waiting":j.waiting,
                        "stage":j.stage,"elapsed":j.started.elapsed().as_secs(),"all":j.all
                    }));
                    let bots = (revision != Some(state.revision)).then(|| {
                        state
                            .bots
                            .as_ref()
                            .unwrap()
                            .iter()
                            .map(|bot| state.visible(bot).public())
                            .collect::<Vec<_>>()
                    });
                    // A deadline can pass without changing the saved revision.
                    let now = timestamp_millis();
                    let due: Vec<_> = state
                        .bots
                        .as_ref()
                        .unwrap()
                        .iter()
                        .filter(|bot| bot.due(now))
                        .map(|bot| bot.id)
                        .collect();
                    return Ok(json!({"revision":state.revision,"bots":bots,"job":job,"due":due}));
                }
                Pause { id, .. } | Stop { id } => {
                    let j = state
                        .job
                        .as_mut()
                        .filter(|j| j.id == id)
                        .ok_or("This run has finished.")?;
                    if let Pause { paused, .. } = action {
                        j.paused = paused
                    } else {
                        j.stop = true
                    }
                    j.token.cancel();
                    return Ok(Value::Null);
                }
                Save { draft } => {
                    let bot = state.draft(draft)?;
                    if state.job.as_ref().is_some_and(|j| j.id == bot.id) {
                        return Err("Stop this run before editing the bot.".into());
                    }
                    let id = bot.id;
                    self.bots.save(&mut state, bot)?;
                    state.picks.clear();
                    return Ok(json!(id));
                }
                Delete { id } => {
                    state.find(id)?;
                    if state.job.as_ref().is_some_and(|j| j.id == id) {
                        return Err("Stop this run before deleting the bot.".into());
                    }
                    fs::remove_file(self.bots.path(id)).map_err(|e| e.to_string())?;
                    state.bots.as_mut().unwrap().retain(|b| b.id != id);
                    state.revision += 1;
                    return Ok(Value::Null);
                }
                Seen { id, .. }
                | Hide { id, .. }
                | Restore { id, .. }
                | RestoreAll { id }
                | Overview { id }
                | View { id, .. } => {
                    let mut bot = state.find(id)?.clone();
                    match action {
                        Seen { file, .. } => {
                            let row = &mut bot
                                .rows
                                .iter_mut()
                                .find(|r| r.row.id == file)
                                .ok_or("File missing.")?
                                .row;
                            row.badge.clear();
                            row.review_seen = row.status == "Needs review" && row.failure.is_none();
                        }
                        Hide { pair, .. } | Restore { pair, .. } => {
                            if pair[0] == pair[1]
                                || !pair
                                    .iter()
                                    .all(|id| bot.rows.iter().any(|r| r.row.id == *id))
                            {
                                return Err("Invalid connection.".into());
                            }
                            // Connections are undirected. Older bots can contain both orders.
                            let reverse = [pair[1], pair[0]];
                            let same = |entry: &[Uuid; 2]| *entry == pair || *entry == reverse;
                            if matches!(action, Restore { .. }) {
                                bot.hidden.retain(|entry| !same(entry));
                            } else if !bot.hidden.iter().any(same) {
                                bot.hidden.push(pair);
                            }
                        }
                        RestoreAll { .. } => bot.hidden.clear(),
                        Overview { .. } => bot.view = Some("Overview".into()),
                        View { graph, .. } => {
                            bot.view = Some(if graph { "Graph" } else { "List" }.into())
                        }
                        _ => unreachable!(),
                    }
                    self.bots.save(&mut state, bot)?;
                    return Ok(Value::Null);
                }
                Open { id, file } | Chat { id, file } => {
                    // File extraction and chat storage must not block pause or cancellation.
                    let bot = state.find(id)?.clone();
                    drop(state);
                    let record = bot
                        .rows
                        .iter()
                        .find(|r| r.row.id == file)
                        .ok_or("File missing.")?;
                    return if matches!(action, Chat { .. }) {
                        self.bot_chat(&record.row)
                    } else {
                        self.bot_open(&bot, record)
                    };
                }
                Summarize { id } => {
                    let bot = state.find(id)?;
                    if bot.kind == Kind::Privacy || bot.rows.is_empty() {
                        return Err("No results available for synthesis.".into());
                    }
                    (bot.clone(), false, false)
                }
                Retry { id } => (state.find(id)?.clone(), false, false),
                Run { id, all } => (state.find(id)?.clone(), all, false),
                Samples {
                    id,
                    source,
                    security,
                    privacy,
                } => {
                    let privacy = privacy
                        || id
                            .map(|id| state.find(id).map(|bot| bot.kind == Kind::Privacy))
                            .transpose()?
                            .unwrap_or(false);
                    let grant = if let Some(key) = source {
                        state.picks.get(&key)
                    } else {
                        state.find(id.ok_or("Choose files.")?)?.source.as_ref()
                    }
                    .ok_or("Choose files again.")?
                    .clone();
                    drop(state);
                    let candidates = grant.samples(self, security, None)?;
                    return Ok(Value::Array(
                        candidates
                            .into_iter()
                            .enumerate()
                            .map(|(index, input)| {
                                let name = if privacy {
                                    format!("Private file {}", index + 1)
                                } else {
                                    input.name
                                };
                                json!({"key":sources::digest(input.key.as_bytes()),"name":name})
                            })
                            .collect(),
                    ));
                }
                Suggestion { id, pair, restore } => {
                    if state
                        .job
                        .as_ref()
                        .is_some_and(|job| job.id == id && !job.report_only)
                    {
                        return Err("Wait for this run to finish before reviewing tags.".into());
                    }
                    let mut bot = state.find(id)?.clone();
                    bot.review_pair(pair, restore)?;
                    self.bots.save(&mut state, bot)?;
                    return Ok(Value::Null);
                }
                MergeTags { id, from, into } => {
                    if state
                        .job
                        .as_ref()
                        .is_some_and(|job| job.id == id && !job.report_only)
                    {
                        return Err("Wait for this run to finish before merging tags.".into());
                    }
                    let mut bot = state.find(id)?.clone();
                    bot.merge_tags(&from, &into)?;
                    self.bots.save(&mut state, bot)?;
                    if let Some(job) = state.job.as_mut().filter(|j| j.id == id) {
                        job.stop = true;
                        job.token.cancel();
                    }
                    return Ok(Value::Null);
                }
                Columns { id, columns } => {
                    let mut bot = state.find(id)?.clone();
                    if let Some(keys) = &columns {
                        let mut seen = std::collections::BTreeSet::new();
                        if keys.len() > 64
                            || keys.iter().any(|key| {
                                !seen.insert(key)
                                    || !bot.rows.iter().any(|r| r.row.values.contains_key(key))
                            })
                        {
                            return Err("Choose up to 64 available columns.".into());
                        }
                    }
                    bot.columns = columns;
                    self.bots.save(&mut state, bot)?;
                    return Ok(Value::Null);
                }
                Try { draft, .. } => (state.draft(draft)?, true, true),
                Tick => {
                    if state.job.is_some() {
                        return Ok(Value::Null);
                    }
                    let now = timestamp_millis();
                    let bots = state.bots.as_ref().unwrap();
                    if let Some(bot) = bots.iter().filter(|b| b.due(now)).min_by_key(|b| b.next) {
                        (bot.clone(), false, false)
                    } else if let Some(bot) = bots
                        .iter()
                        .filter(|b| b.refresh_due(now))
                        .min_by_key(|b| b.report.refresh_after)
                    {
                        report_only = true;
                        (bot.clone(), false, false)
                    } else {
                        return Ok(Value::Null);
                    }
                }
            };
            if state.job.is_some() {
                return Err("Another bot is running. Wait for it or stop it first.".into());
            }
            if bot.stale && !all {
                return Err("The task changed. Confirm Run again on all files.".into());
            }
            if all && !trial {
                let mut preview = bot.clone();
                preview.rows.clear();
                preview.report = report::Report::default();
                preview.suggestions.clear();
                preview.issue.clear();
                preview.comparison_pending = false;
                state.preview = Some(preview);
                state.revision += 1;
            }
            // Consume a queued refresh once. Stop and invalid replies must not cause
            // an automatic retry every scheduler tick.
            if report_only && bot.report.refresh_after.take().is_some() {
                self.bots.save(&mut state, bot.clone())?;
            }
            state.job = Some(Job {
                report_only,
                started: std::time::Instant::now(),
                stage: "Checking model".into(),
                all: all && !trial,
                id: bot.id,
                paused: false,
                stop: false,
                token: CancellationToken::new(),
                done: 0,
                total: 0,
                waiting: false,
            });
            (bot, all, trial)
        };
        if report_only {
            return self.refresh_report(bot).await;
        }
        self.execute_bot(bot, all, trial, retry, sample.as_deref())
            .await
    }
}
