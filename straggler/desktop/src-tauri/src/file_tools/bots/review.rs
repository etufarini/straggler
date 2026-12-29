use super::*;
use std::collections::BTreeSet;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct ResultText {
    status: String,
    reason: String,
    answer: String,
    groups: Vec<String>,
    values: BTreeMap<String, String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    id: Uuid,
    version: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Change {
    Edit {
        answer: String,
        groups: Vec<String>,
        values: BTreeMap<String, String>,
        status: String,
    },
    Status {
        status: String,
    },
    Tags {
        add: Vec<String>,
        remove: Vec<String>,
    },
    Reset,
}

impl Row {
    fn snapshot(&self) -> ResultText {
        ResultText {
            status: self.status.clone(),
            reason: self.reason.clone(),
            answer: self.answer.clone(),
            groups: self.groups.clone(),
            values: self.values.clone(),
        }
    }

    // New evidence belongs to the new analysis. Never silently attach an old
    // correction to it, including after an explicit rebuild of the same file.
    pub(super) fn compare_with(&mut self, old: &Row) {
        self.previous = old
            .previous
            .clone()
            .or_else(|| old.original.as_ref().map(|_| old.snapshot()));
        if self.previous.is_some() && self.failure.is_none() && self.status != "Skipped" {
            self.original = Some(self.snapshot());
            self.status = "Needs review".into();
            self.reason = "Compare the previous review with this new analysis.".into();
        }
    }

    fn set_review_status(&mut self, status: &str) -> Result<()> {
        if !matches!(status, "Reviewed" | "Needs review" | "Excluded") {
            return Err("Invalid review status.".into());
        }
        self.status = status.into();
        self.reason.clear();
        Ok(())
    }

    fn apply_review(&mut self, change: &Change, kind: &Kind) -> Result<()> {
        if self.failure.is_some() || self.status == "Skipped" {
            return Err("Retry failed or skipped files before reviewing them.".into());
        }
        if *kind == Kind::Privacy && matches!(change, Change::Tags { .. } | Change::Edit { .. }) {
            return Err("Privacy results only support status changes.".into());
        }
        if matches!(change, Change::Reset) {
            let original = self
                .original
                .take()
                .ok_or("No original result to restore.")?;
            self.status = original.status;
            self.reason = original.reason;
            self.answer = original.answer;
            self.groups = original.groups;
            self.values = original.values;
        } else {
            if self.original.is_none() {
                self.original = Some(self.snapshot());
            }
            match change {
                Change::Edit {
                    answer,
                    groups,
                    values,
                    status,
                } => {
                    if answer.len() > 32768 || answer.contains('\0') {
                        return Err("Result exceeds 32 KiB or contains invalid text.".into());
                    }
                    let fields: &[&str] = match kind {
                        Kind::Invoice => &["Supplier", "Date", "Total"],
                        Kind::Contract => &["Counterparty", "Deadline", "Notice"],
                        _ => &[],
                    };
                    for (key, value) in values {
                        if !(fields.contains(&key.as_str()) || self.values.contains_key(key))
                            || value.len() > 2048
                            || value.contains('\0')
                        {
                            return Err("Invalid field or value over 2 KiB.".into());
                        }
                        if value.trim().is_empty() {
                            self.values.remove(key);
                        } else {
                            self.values.insert(key.clone(), value.trim().into());
                        }
                    }
                    self.groups = checked_tags(groups)?;
                    self.answer = answer.trim().into();
                    self.set_review_status(status)?;
                }
                Change::Status { status } => self.set_review_status(status)?,
                Change::Tags { add, remove } => {
                    let remove: BTreeSet<_> =
                        checked_tags(remove)?.iter().map(|t| tags::key(t)).collect();
                    let add = checked_tags(add)?;
                    if remove.is_empty() && add.is_empty() {
                        return Err("Choose tags to add or remove.".into());
                    }
                    self.groups.retain(|t| !remove.contains(&tags::key(t)));
                    self.groups.extend(add);
                    self.groups = checked_tags(&self.groups)?;
                }
                Change::Reset => unreachable!(),
            }
        }
        if !matches!(change, Change::Tags { .. }) {
            self.previous = None;
        }
        self.version = Some(Uuid::new_v4());
        self.badge.clear();
        self.review_seen = false;
        Ok(())
    }
}

pub(super) fn validate_tag(tag: &str) -> Result<()> {
    if tag.trim().is_empty() || tag.len() > 100 || tag.chars().any(char::is_control) {
        return Err("Use nonempty tags of up to 100 bytes each.".into());
    }
    Ok(())
}

fn checked_tags(input: &[String]) -> Result<Vec<String>> {
    let mut seen = BTreeSet::new();
    let mut groups = Vec::new();
    for tag in input {
        validate_tag(tag)?;
        if seen.insert(tags::key(tag)) {
            groups.push(tag.trim().into());
        }
    }
    if groups.len() > 12 {
        return Err("Use at most 12 tags per result.".into());
    }
    Ok(groups)
}

impl Bot {
    // The caller works on a private clone and commits once after all validations.
    pub(super) fn review(&mut self, files: Vec<Target>, change: Change) -> Result<()> {
        if self.stale
            || files.is_empty()
            || files.len() > self.rows.len()
            || (matches!(change, Change::Edit { .. }) && files.len() != 1)
        {
            return Err("Select current results to review.".into());
        }
        let count = files.len();
        let mut pending: BTreeMap<_, _> = files.into_iter().map(|f| (f.id, f.version)).collect();
        if pending.len() != count {
            return Err("Duplicate result.".into());
        }
        for record in &mut self.rows {
            let row = &mut record.row;
            if let Some(version) = pending.remove(&row.id) {
                if version != row.version || record.incomplete {
                    return Err("Result changed. Reopen it before saving.".into());
                }
                row.apply_review(&change, &self.kind)?;
            }
        }
        if !pending.is_empty() {
            return Err("File missing.".into());
        }
        self.normalize_tags();
        let active: BTreeSet<_> = self
            .rows
            .iter()
            .filter(|r| r.row.status != "Excluded")
            .flat_map(|r| &r.row.groups)
            .collect();
        self.suggestions
            .retain(|pair| pair.iter().all(|tag| active.contains(tag)));
        self.queue_report(timestamp_millis());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protected_results_and_evidence_cannot_be_edited() {
        let edit = Change::Edit {
            answer: "Corrected".into(),
            status: "Reviewed".into(),
            groups: vec!["Bills".into()],
            values: BTreeMap::from([("Total".into(), "EUR 19.20".into())]),
        };
        let row = Row {
            status: "Done".into(),
            quote: "Evidence".into(),
            ..Default::default()
        };
        assert!(row.clone().apply_review(&edit, &Kind::Privacy).is_err());
        assert!(row.clone().apply_review(&edit, &Kind::Paper).is_err());
        let mut failed = row.clone();
        failed.failure = Some("Failed".into());
        assert!(failed.apply_review(&edit, &Kind::Invoice).is_err());
        assert!(serde_json::from_value::<Change>(
            json!({"type":"status","status":"Reviewed","quote":"Replacement"})
        )
        .is_err());
        let mut result = row.clone();
        result.apply_review(&edit, &Kind::Invoice).unwrap();
        assert_eq!(result.values["Total"], "EUR 19.20");
        assert_eq!(result.quote, row.quote);
        result
            .apply_review(
                &Change::Tags {
                    add: vec!["Tax".into()],
                    remove: vec!["bills".into()],
                },
                &Kind::Invoice,
            )
            .unwrap();
        assert_eq!(result.groups, ["Tax"]);
        result.apply_review(&Change::Reset, &Kind::Invoice).unwrap();
        assert!(result.groups.is_empty() && result.values.is_empty());
        assert_eq!(result.status, "Done");
    }
}
