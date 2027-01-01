use super::*;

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
    RefreshKnowledge {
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
    RenameGroup {
        id: Uuid,
        from: String,
        into: String,
        count: usize,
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
    Review {
        id: Uuid,
        files: Vec<review::Target>,
        change: review::Change,
    },
    ReadReviews {
        id: Uuid,
        files: Vec<Uuid>,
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
        if self.cloud.active()?.is_some() || self.bot_model().await.is_ok() {
            self.bot_action(Action::Tick).await?;
        }
        Ok(())
    }
    pub async fn bot_action(&self, action: Action) -> Result<Value> {
        use Action::*;
        let refresh = matches!(action, RefreshKnowledge { .. });
        let scheduled = matches!(action, Tick);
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
                    let changed = state.find(id).is_ok_and(|old| {
                        old.online != bot.online
                            || !old
                                .references
                                .iter()
                                .all(|r| bot.references.iter().any(|b| r.public() == b.public()))
                    });
                    self.bots.save(&mut state, bot)?;
                    if changed {
                        self.embedding.forget(crate::embedding::Scope::Bot(id))?;
                    }
                    state.picks.clear();
                    return Ok(json!(id));
                }
                Delete { id } => {
                    self.bots.delete(&mut state, id)?;
                    self.embedding.forget(crate::embedding::Scope::Bot(id))?;
                    return Ok(Value::Null);
                }
                ReadReviews { id, .. }
                | Seen { id, .. }
                | Hide { id, .. }
                | Restore { id, .. }
                | RestoreAll { id }
                | Overview { id }
                | View { id, .. } => {
                    let mut bot = state.find(id)?.clone();
                    match action {
                        ReadReviews { files, .. } => {
                            if bot.stale || state.job.as_ref().is_some_and(|job| job.id == id) {
                                return Err(
                                    "Wait for current bot results before marking reviews as read."
                                        .into(),
                                );
                            }
                            // Validate against the bot's own records. Only the clone is
                            // changed until every selected result has been checked.
                            if files.is_empty() || files.len() > bot.rows.len() {
                                return Err("Invalid review selection.".into());
                            }
                            let count = files.len();
                            let mut pending: std::collections::HashSet<_> =
                                files.into_iter().collect();
                            if pending.len() != count {
                                return Err("Duplicate result.".into());
                            }
                            for record in &mut bot.rows {
                                let row = &mut record.row;
                                if pending.remove(&row.id) {
                                    if row.status != "Needs review" || row.failure.is_some() {
                                        return Err("Result is not available for review.".into());
                                    }
                                    row.badge.clear();
                                    row.review_seen = true;
                                }
                            }
                            if !pending.is_empty() {
                                return Err("File missing.".into());
                            }
                        }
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
                RefreshKnowledge { id } => (state.find(id)?.clone(), false, false),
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
                Review { id, files, change } => {
                    if state
                        .job
                        .as_ref()
                        .is_some_and(|job| job.id == id && !job.report_only)
                    {
                        return Err("Wait for this run to finish before reviewing results.".into());
                    }
                    let mut bot = state.find(id)?.clone();
                    bot.review(files, change)?;
                    self.bots.save(&mut state, bot)?;
                    if let Some(job) = state.job.as_mut().filter(|job| job.id == id) {
                        job.stop = true;
                        job.token.cancel();
                    }
                    return Ok(Value::Null);
                }
                MergeTags { id, .. } | RenameGroup { id, .. } => {
                    if state
                        .job
                        .as_ref()
                        .is_some_and(|job| job.id == id && !job.report_only)
                    {
                        return Err("Wait for this run to finish before changing tags.".into());
                    }
                    let mut bot = state.find(id)?.clone();
                    match action {
                        MergeTags { from, into, .. } => bot.merge_tags(&from, &into)?,
                        RenameGroup {
                            from, into, count, ..
                        } => bot.rename_group(&from, &into, count)?,
                        _ => unreachable!(),
                    }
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
            let cloud = if refresh { None } else { self.cloud.active()? };
            if let Some(active) = &cloud {
                if let Err(error) = self.check_bot_cloud(active, scheduled) {
                    if scheduled {
                        // Leave both the deadline and any queued report untouched.
                        return Ok(Value::Null);
                    }
                    return Err(error);
                }
            }
            if bot.stale && !all && !refresh {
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
                cloud,
                scheduled,
                network: !trial
                    && !retry
                    && !bot.online.manual
                    && (!scheduled || bot.online.scheduled),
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
        if refresh {
            let mut bot = bot;
            let result = bot.update_online(self, true).await;
            let mut state = self.bots.lock()?;
            let stopped = state.job.take().is_some_and(|job| job.stop);
            if stopped {
                return Err(STOPPED.into());
            }
            result?;
            let mut saved = state.find(bot.id)?.clone();
            saved.cache = bot.cache;
            self.bots.save(&mut state, saved)?;
            return Ok(Value::Null);
        }
        if report_only {
            return self.refresh_report(bot).await;
        }
        self.execute_bot(bot, all, trial, retry, sample.as_deref())
            .await
    }
}
