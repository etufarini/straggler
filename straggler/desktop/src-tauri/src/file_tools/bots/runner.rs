use super::*;
use sources::{digest, extract, write_note};

fn note_block(text: &str) -> String {
    // CommonMark treats a lone CR as a line ending too. Keep every line of
    // untrusted file and model text inside the indented code block.
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    format!("    {}", normalized.replace('\n', "\n    "))
}

impl Schedule {
    pub(super) fn next(&self, now: u64) -> Result<u64> {
        match self {
            Self::Manual => Ok(0),
            Self::Hours {
                hours: hours @ 1..=24,
            } => Ok(now + u64::from(*hours) * 3600000),
            Self::Days { days, time }
                if !days.is_empty() && days.len() <= 7 && days.iter().all(|d| *d < 7) =>
            {
                let (h, m) = time.split_once(':').ok_or("Choose a time.")?;
                let hour = h
                    .parse::<i32>()
                    .ok()
                    .filter(|v| (0..24).contains(v))
                    .ok_or("Invalid hour.")?;
                let minute = m
                    .parse::<i32>()
                    .ok()
                    .filter(|v| (0..60).contains(v))
                    .ok_or("Invalid minute.")?;
                let seconds = (now / 1000) as libc::time_t;
                // Calendar arithmetic in local time keeps the chosen hour across DST.
                let mut local = std::mem::MaybeUninit::uninit();
                if unsafe { libc::localtime_r(&seconds, local.as_mut_ptr()) }.is_null() {
                    return Err("Local time unavailable.".into());
                }
                let local = unsafe { local.assume_init() };
                for offset in 0..=7 {
                    if !days.contains(&(((local.tm_wday + offset) % 7) as u8)) {
                        continue;
                    }
                    let mut next = local;
                    next.tm_mday += offset;
                    next.tm_hour = hour;
                    next.tm_min = minute;
                    next.tm_sec = 0;
                    next.tm_isdst = -1;
                    let at = unsafe { libc::mktime(&mut next) };
                    if at > seconds {
                        return Ok(at as u64 * 1000);
                    }
                }
                Err("Choose a future time.".into())
            }
            _ => Err("Choose 1–24 hours or a day and time.".into()),
        }
    }
}
fn save_file_note(runtime: &Runtime, source: &Source, bot: &mut Bot, row: &mut Row) -> Result<()> {
    let id = row.id;
    let note = [
        &row.name,
        &row.answer,
        &row.reason,
        &row.groups.join(", "),
        &row.quote,
        &row.location,
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .map(|s| note_block(s))
    .collect::<Vec<_>>()
    .join("\n\n");
    if let Err(reason) = write_note(&source.root(runtime, 0)?, bot, &id.to_string(), &note) {
        row.status = "Needs review".into();
        row.reason = format!("{} {reason}", row.reason).trim().to_string()
    }
    Ok(())
}

fn merge_preferences(old: &Bot, bot: &mut Bot) {
    bot.hidden.clone_from(&old.hidden);
    bot.view.clone_from(&old.view);
    bot.columns.clone_from(&old.columns);
    let previous: BTreeMap<_, _> = old.rows.iter().map(|r| (r.row.id, r)).collect();
    for record in &mut bot.rows {
        if let Some(previous) = previous
            .get(&record.row.id)
            .filter(|r| r.hash == record.hash && r.context_hash == record.context_hash)
        {
            record.row.badge.clone_from(&previous.row.badge);
            // Reading an unchanged result during a run must survive the next checkpoint.
            if previous.row.review_seen
                && record.row.reason == previous.row.reason
                && record.row.location == previous.row.location
                && record.row.groups == previous.row.groups
                && record.row.answer == previous.row.answer
                && record.row.quote == previous.row.quote
                && record.row.values == previous.row.values
                && record.row.status == previous.row.status
                && record.row.failure == previous.row.failure
            {
                record.row.review_seen = true;
            }
        }
    }
}
impl Runtime {
    pub(super) fn bot_stage(&self, stage: impl Into<String>) -> Result<()> {
        self.bots.lock()?.job.as_mut().ok_or("Run ended.")?.stage = stage.into();
        Ok(())
    }

    pub(super) async fn execute_bot(
        &self,
        mut bot: Bot,
        all: bool,
        trial: bool,
        retry: bool,
        sample: Option<&str>,
    ) -> Result<Value> {
        let mut result = self.process_bot(&mut bot, all, trial, retry, sample).await;
        if all && !trial && matches!(&result, Err(message) if message == STOPPED) {
            result = Err(REBUILD_STOPPED.into());
        }
        let ready = self.server.lock().map_err(|e| e.to_string())?.phase == "ready";
        let mut state = self.bots.lock()?;
        let ready = ready || state.job.as_ref().is_some_and(|job| job.cloud.is_some());
        state.job = None;
        let preview = state.preview.take();
        if preview.is_some() {
            state.revision += 1;
        }
        if !trial {
            if let Err(message) = &result {
                bot = state.find(bot.id)?.clone();
                bot.issue = message.clone();
            } else {
                merge_preferences(preview.as_ref().unwrap_or(state.find(bot.id)?), &mut bot);
                if !retry {
                    bot.last = timestamp_millis();
                }
                bot.stale = false;
            }
            // Coalesce missed periods. Keep overdue jobs pending until a model is available.
            if !retry && (result.is_ok() || ready) {
                bot.next = bot.schedule.next(timestamp_millis())?;
            }
            self.bots.save(&mut state, bot)?;
        }
        result
    }
    async fn process_bot(
        &self,
        bot: &mut Bot,
        all: bool,
        trial: bool,
        retry: bool,
        sample: Option<&str>,
    ) -> Result<Value> {
        let source = bot
            .source
            .clone()
            .ok_or("Choose a folder or attach files in Edit.")?;
        let (details, _, model) = self.bot_model().await?;
        let run = details.run_id;
        let result_model = if self
            .bots
            .lock()?
            .job
            .as_ref()
            .is_some_and(|job| job.cloud.is_some())
        {
            model.clone()
        } else {
            format!("Local · {model}")
        };
        self.bot_stage("Scanning files")?;
        let mut inputs = if trial {
            source
                .samples(self, bot.kind == Kind::Security, sample)?
                .into_iter()
                .take(1)
                .collect()
        } else {
            source.scan(self)?
        };
        let mut unavailable = 0;
        if retry {
            let failed: std::collections::HashSet<_> = bot
                .rows
                .iter()
                .filter(|r| r.incomplete || r.row.failure.is_some())
                .map(|r| r.path.as_str())
                .collect();
            inputs.retain(|input| failed.contains(input.key.as_str()));
            unavailable = failed.len().saturating_sub(inputs.len());
            if inputs.is_empty() {
                return Err(
                    "No failed files are available to retry. Previous results were kept.".into(),
                );
            }
        }
        let knowledge = bot.prepare_references(self).await?;
        let session = self.embedding.session(bot.enhanced);
        let scope = if trial {
            crate::embedding::Scope::Temporary(Uuid::new_v4())
        } else {
            crate::embedding::Scope::Bot(bot.id)
        };
        bot.search_used = if knowledge.is_none() {
            ""
        } else if session.is_some() {
            "Enhanced"
        } else if self.embedding.requested(bot.enhanced) {
            "Standard (embedding unavailable)"
        } else {
            "Standard"
        }
        .into();
        let fingerprint = knowledge.as_ref().map(|index| {
            format!(
                "{}:{}",
                index.fingerprint,
                session.as_ref().map_or("standard", |s| &s.profile)
            )
        });
        let knowledge_hash = fingerprint.as_ref();
        let count = inputs.len();
        self.bots.lock()?.job.as_mut().unwrap().total = count;
        bot.issue.clear();
        let mut added = 0;
        let mut updated = 0;
        let first = bot.last == 0;
        // Preserve file identity and change counts, never previous tag candidates.
        let rebuilding = all && !trial;
        let previous = if rebuilding {
            bot.report = report::Report::default();
            std::mem::take(&mut bot.rows)
        } else {
            Vec::new()
        };
        let baseline = if rebuilding { &previous } else { &bot.rows };
        let indices: BTreeMap<_, _> = baseline
            .iter()
            .enumerate()
            .map(|(i, r)| (r.path.clone(), i))
            .collect();
        let mut present = std::collections::HashSet::new();
        for input in inputs {
            self.ready_for_bot().await?;
            present.insert(input.key.clone());
            let index = indices.get(&input.key).copied();
            let old = index.map(|i| {
                if rebuilding {
                    &previous[i]
                } else {
                    &bot.rows[i]
                }
            });
            // Only the public display name may reach the renderer, including during reads.
            let id = old.map(|r| r.row.id).unwrap_or_else(Uuid::new_v4);
            let name = if bot.kind == Kind::Privacy {
                format!("Private file {}", &id.to_string()[..8])
            } else {
                input.name.clone()
            };
            self.bot_stage(format!("Reading {name}"))?;
            let bytes = source.bytes(self, &input);
            let hash = match &bytes {
                Ok(data) => digest(data),
                Err(message) => format!("unreadable-{}", digest(message.as_bytes())),
            };
            // A checkpoint can contain rows from several snapshots after Stop.
            // Reuse a ranking only when that particular row saw the same corpus.
            if !all
                && !retry
                && old.is_some_and(|r| {
                    !r.incomplete && r.hash == hash && r.knowledge_hash.as_ref() == knowledge_hash
                })
            {
                self.bots.lock()?.job.as_mut().unwrap().done += 1;
                continue;
            }
            let mut extracted = None;
            let mut context = knowledge::Context::default();
            if let Some(index) = &knowledge {
                if let Ok(data) = &bytes {
                    let result = extract(&input.name, data);
                    if let Ok(text) = &result {
                        let result = loop {
                            let token = self.ready_for_bot().await?;
                            tokio::select! {biased;
                            _=token.cancelled()=>continue,
                            result=bot.context(index,text,&input.name,session.as_ref(),scope)=>break result
                            }
                        };
                        if trial {
                            self.embedding.forget(scope)?
                        }
                        context = result?;
                        if context.fallback {
                            bot.search_used = "Standard fallback used".into();
                        }
                    }
                    extracted = Some(result);
                }
            }
            let context_hash = context
                .prompts
                .iter()
                .any(|p| !p.is_empty())
                .then(|| digest(context.prompts.join("\0").as_bytes()));
            let changed = old.is_none_or(|r| r.hash != hash || r.context_hash != context_hash);
            if retry || all || changed || old.is_some_and(|r| r.incomplete) {
                let badge = if !changed || first {
                    String::new()
                } else if old.is_none() {
                    "New".into()
                } else {
                    "Updated".into()
                };
                let mut row = Row {
                    id,
                    name,
                    badge,
                    references: context.labels,
                    status: "Done".into(),
                    ..Default::default()
                };
                let mut interrupted = None;
                match extracted.unwrap_or_else(|| bytes.and_then(|b| extract(&input.name, &b))) {
                    Ok(text) => {
                        row.model = Some(result_model.clone());
                        if let Err(reason) = self
                            .analyze(bot, run, &text, &mut row, &input.name, &context.prompts)
                            .await
                        {
                            if trial || row.quote.is_empty() {
                                return Err(reason);
                            }
                            row.status = "Needs review".into();
                            row.reason =
                                "Only part of this file was processed. Run again to finish.".into();
                            row.failure = Some("Processing interrupted.".into());
                            interrupted = Some(reason);
                        }
                    }
                    Err(error) => {
                        row.status = "Skipped".into();
                        row.reason = error
                    }
                }
                if interrupted.is_none() {
                    self.ready_for_bot().await?;
                }
                if trial {
                    return Ok(json!(row));
                }
                self.bot_stage(format!("Saving results for {}", row.name))?;
                row.version = Some(Uuid::new_v4());
                if let Some(old) = old {
                    row.compare_with(&old.row);
                }
                if bot.notes && !rebuilding && interrupted.is_none() {
                    save_file_note(self, &source, bot, &mut row)?;
                }
                let record = Record {
                    incomplete: interrupted.is_some(),
                    row,
                    hash,
                    context_hash,
                    knowledge_hash: knowledge_hash.filter(|_| !context.fallback).cloned(),
                    path: input.key,
                };
                if let Some(i) = index.filter(|_| !rebuilding) {
                    bot.rows[i] = record;
                } else {
                    bot.rows.push(record);
                }
                if index.is_some() {
                    if changed {
                        updated += 1
                    }
                } else {
                    added += 1
                }
                bot.invalidate_report();
                bot.model.clone_from(&model);
                bot.issue = INTERRUPTED.into();
                let mut state = self.bots.lock()?;
                merge_preferences(state.find(bot.id)?, bot);
                self.bots.save(&mut state, bot.clone())?;
                if let Some(reason) = interrupted {
                    return Err(reason);
                }
            } else if let Some(i) = index {
                // A new reference that did not affect this result needs no model call.
                bot.rows[i].knowledge_hash = knowledge_hash.filter(|_| !context.fallback).cloned();
            }
            self.bots.lock()?.job.as_mut().unwrap().done += 1;
        }
        self.bot_stage("Finishing run")?;
        self.ready_for_bot().await?;
        if source.folder() {
            source.root(self, 0)?;
        }
        if !retry {
            bot.rows.retain(|r| present.contains(&r.path));
        }
        self.summarize_bot(bot, run).await?;
        if retry {
            bot.issue.clear();
            bot.changes = format!("Retried {count} · {unavailable} unavailable");
            self.compare_tags(bot, run).await?;
            return Ok(Value::Null);
        }
        let removed = indices
            .keys()
            .filter(|path| !present.contains(*path))
            .count();
        bot.issue.clear();
        if all || bot.comparison_pending || added + updated + removed > 0 {
            self.compare_tags(bot, run).await?;
        }
        bot.changes = if first {
            String::new()
        } else if added + updated + removed == 0 {
            "No new files".into()
        } else {
            format!("{added} new · {updated} updated · {removed} removed")
        };
        if all && !trial {
            let count = bot.rows.len();
            let noun = if count == 1 { "file" } else { "files" };
            let mut report = format!("{count} {noun} reprocessed");
            if added + updated + removed > 0 && !first {
                report.push_str(&format!(" · {}", bot.changes));
            }
            bot.changes = report;
        }
        if bot.notes {
            // Do not touch earlier notes while a rebuild can still be cancelled.
            if rebuilding {
                for mut record in std::mem::take(&mut bot.rows) {
                    save_file_note(self, &source, bot, &mut record.row)?;
                    bot.rows.push(record);
                }
            }
            let mut index = String::from("# Straggler notes\n\n");
            for r in &bot.rows {
                index.push_str(&format!(
                    "- [{}]({}.md)\n",
                    r.row.name.replace(['[', ']', '<', '>', '!', '\\'], " "),
                    r.row.id
                ))
            }
            if let Err(reason) = write_note(&source.root(self, 0)?, bot, "Index", &index) {
                bot.issue = format!("{} Index: {reason}", bot.issue).trim().to_owned()
            }
        }
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn note_blocks_keep_markdown_literal_across_line_endings() {
        assert_eq!(
            note_block("Answer\r![image](https://example.invalid/x)\r\n# Title\n\n<link>"),
            "    Answer\n    ![image](https://example.invalid/x)\n    # Title\n    \n    <link>"
        );
    }

    #[test]
    fn schedule_validates_and_skips_missed_periods() {
        let now = 1_800_000_000_000;
        let hours = |hours| Schedule::Hours { hours }.next(now);
        assert_eq!(hours(1), Ok(now + 3_600_000));
        assert!(hours(0).is_err());
        assert!(hours(25).is_err());
        assert_eq!(Schedule::Manual.next(now), Ok(0));
        let days = |days, time: &str| {
            Schedule::Days {
                days,
                time: time.to_owned(),
            }
            .next(now)
        };
        assert!(days(vec![], "10:10").is_err());
        assert!(days(vec![7], "12:09").is_err());
        assert!(days(vec![0], "25:60").is_err());
        let next = days(vec![0, 1, 2, 3, 4, 5, 6], "08:30").unwrap();
        assert!(next > now && next <= now + 26 * 3600000);
    }
}
