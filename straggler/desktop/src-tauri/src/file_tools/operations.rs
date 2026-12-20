use super::{
    folder::{self, Folder, ParentPlan, Snapshot, Version},
    Hunk,
};
use crate::Result;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub(super) const STALE_ORIGINAL: &str = "The file changed. Request a new change.";
pub(super) const EDIT_ARGUMENTS: &str =
    "Supply old_text and new_text, or an ordered list of 1–20 edits.";
pub(super) const NO_EXACT_MATCH: &str =
    "The exact text was not found. Read the file and copy the text to replace.";

pub(super) const MAX_HUNK_BYTES: usize = 24 * 1024;
const MAX_REPLACEMENTS: usize = 20;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionPolicy {
    Ask,
    Automatic,
    Off,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EditPolicy {
    pub edit: ActionPolicy,
    pub r#move: ActionPolicy,
    pub delete: ActionPolicy,
}

impl EditPolicy {
    pub const OFF: Self = Self {
        edit: ActionPolicy::Off,
        r#move: ActionPolicy::Off,
        delete: ActionPolicy::Off,
    };

    pub const ASK_EDIT: Self = Self {
        edit: ActionPolicy::Ask,
        ..Self::OFF
    };

    pub(super) fn for_tool(self, name: &str) -> ActionPolicy {
        match name {
            "edit_file" | "write_file" => self.edit,
            "move_file" => self.r#move,
            "delete_file" => self.delete,
            _ => ActionPolicy::Off,
        }
    }

    pub(super) fn has_automatic(self) -> bool {
        [self.edit, self.r#move, self.delete].contains(&ActionPolicy::Automatic)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeKind {
    Write,
    Delete,
    Move,
}

pub(super) enum Operation {
    Write {
        path: String,
        text: String,
        version: Option<Version>,
    },
    Delete {
        path: String,
        version: Version,
    },
    Move {
        from: String,
        to: String,
        version: Version,
    },
}

impl Operation {
    pub fn path(&self) -> &str {
        match self {
            Self::Write { path, .. } | Self::Delete { path, .. } => path,
            Self::Move { from, .. } => from,
        }
    }

    pub fn destination(&self) -> Option<&str> {
        match self {
            Self::Move { to, .. } => Some(to),
            _ => None,
        }
    }

    pub fn kind(&self) -> ChangeKind {
        match self {
            Self::Write { .. } => ChangeKind::Write,
            Self::Delete { .. } => ChangeKind::Delete,
            Self::Move { .. } => ChangeKind::Move,
        }
    }

    pub fn version(&self) -> Option<&Version> {
        match self {
            Self::Write { version, .. } => version.as_ref(),
            Self::Delete { version, .. } | Self::Move { version, .. } => Some(version),
        }
    }

    pub fn always_review(&self) -> bool {
        std::iter::once(self.path())
            .chain(self.destination())
            .any(|path| path.split('/').any(|component| component.starts_with('.')))
    }
}

pub(super) struct Pending {
    pub preview: Preview,
    pub operation: Operation,
    pub parent: ParentPlan,
    pub destination_parent: Option<ParentPlan>,
}

impl Pending {
    pub fn new(
        folder: &Folder,
        operation: Operation,
        parent: ParentPlan,
        hunks: Vec<Hunk>,
    ) -> Result<Self> {
        let destination_parent = operation
            .destination()
            .map(|path| -> Result<ParentPlan> {
                let plan = folder.plan_parent(path)?;
                if folder.snapshot(path)?.is_some() {
                    return Err("The move destination already exists.".into());
                }
                Ok(plan)
            })
            .transpose()?;
        let folders = parent
            .missing
            .iter()
            .chain(
                destination_parent
                    .iter()
                    .flat_map(|plan| plan.missing.iter()),
            )
            .cloned()
            .collect();
        let preview = Preview {
            id: Uuid::new_v4(),
            path: operation.path().into(),
            create: operation.version().is_none(),
            kind: operation.kind(),
            destination: operation.destination().map(str::to_owned),
            folders,
            hunks,
            approximate: false,
        };
        Ok(Self {
            preview,
            operation,
            parent,
            destination_parent,
        })
    }

    pub fn check_original(&self, folder: &Folder) -> Result<Option<Snapshot>> {
        let current = folder.snapshot(self.operation.path())?;
        if current.as_ref().map(|snapshot| &snapshot.version) != self.operation.version() {
            return Err(STALE_ORIGINAL.into());
        }
        Ok(current)
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub id: Uuid,
    pub path: String,
    pub create: bool,
    pub kind: ChangeKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub destination: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub folders: Vec<String>,
    pub hunks: Vec<Hunk>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub approximate: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Edit {
    pub path: String,
    old_text: Option<String>,
    new_text: Option<String>,
    #[serde(default)]
    replace_all: bool,
    edits: Option<Vec<Replacement>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Replacement {
    old_text: String,
    new_text: String,
    #[serde(default)]
    replace_all: bool,
}

impl Edit {
    pub fn substitutions(self) -> Result<Vec<Replacement>> {
        match (self.edits, self.old_text, self.new_text) {
            (Some(edits), None, None)
                if !edits.is_empty() && edits.len() <= MAX_REPLACEMENTS && !self.replace_all =>
            {
                Ok(edits)
            }
            (None, Some(old_text), Some(new_text)) => Ok(vec![Replacement {
                old_text,
                new_text,
                replace_all: self.replace_all,
            }]),
            _ => Err(EDIT_ARGUMENTS.into()),
        }
    }
}

// Fold only punctuation and non-breaking spaces. Indentation, case and
// identifiers remain significant. Keep source offsets for an exact preview.
fn normalized(text: &str, typography: bool) -> impl Iterator<Item = (usize, char)> + '_ {
    text.char_indices().filter_map(move |(offset, c)| {
        if c == '\r' && text[offset..].starts_with("\r\n") {
            return None;
        }
        let folded = match c {
            '\r' => '\n',
            '‘' | '’' if typography => '\'',
            '“' | '”' if typography => '"',
            '–' | '—' | '‐' | '‑' if typography => '-',
            '\u{00a0}' | '\u{202f}' if typography => ' ',
            _ => c,
        };
        // Include both bytes of CRLF when a match begins with a newline.
        let start = if c == '\n' && text[..offset].ends_with('\r') {
            offset - 1
        } else {
            offset
        };
        Some((start, folded))
    })
}

fn resolve_match<'a>(text: &'a str, old: &str) -> Result<&'a str> {
    for typography in [false, true] {
        let needle: String = normalized(old, typography).map(|(_, c)| c).collect();
        let haystack: String = normalized(text, typography).map(|(_, c)| c).collect();
        let Some(start) = haystack.find(&needle) else {
            continue;
        };
        if haystack.rfind(&needle) != Some(start) {
            return Err(
                "Several passages match after normalization. Include more surrounding text.".into(),
            );
        }
        let mut offsets = normalized(text, typography)
            .map(|(i, _)| i)
            .chain(std::iter::once(text.len()));
        let from = offsets
            .nth(haystack[..start].chars().count())
            .ok_or(NO_EXACT_MATCH)?;
        let to = offsets
            .nth(needle.chars().count() - 1)
            .ok_or(NO_EXACT_MATCH)?;
        return Ok(&text[from..to]);
    }
    Err(NO_EXACT_MATCH.into())
}

pub(super) fn replace_text(original: &str, edits: &mut [Replacement]) -> Result<(String, bool)> {
    let mut text = original.to_owned();
    let mut approximate = false;
    for edit in edits {
        if edit.old_text.is_empty() || edit.old_text == edit.new_text {
            return Err("Supply existing text and a different replacement.".into());
        }
        if !edit.replace_all && !text.contains(&edit.old_text) {
            edit.old_text = resolve_match(&text, &edit.old_text)?.to_owned();
            approximate = true;
        }
        if edit.old_text.contains("\r\n") && edit.new_text.contains('\n') {
            edit.new_text = edit.new_text.replace("\r\n", "\n").replace('\n', "\r\n");
        }
        let matches = text
            .match_indices(&edit.old_text)
            .take(MAX_REPLACEMENTS + 1)
            .count();
        match matches {
            0 => return Err(NO_EXACT_MATCH.into()),
            2.. if !edit.replace_all => return Err("That text occurs more than once. Include surrounding text for a unique match or use replace_all if the user requested every occurrence.".into()),
            count if count > MAX_REPLACEMENTS => return Err("Too many matches to review together. Use a more specific match.".into()),
            _ => {}
        }
        text = text.replace(&edit.old_text, &edit.new_text);
        folder::validate_content(&text)?;
    }
    if text == original {
        return Err("The edits leave the file unchanged.".into());
    }
    Ok((text, approximate))
}

pub(super) fn preview_edit(before: &str, after: &str, edits: &[Replacement]) -> Result<Vec<Hunk>> {
    if let [edit] = edits {
        let offsets: Vec<_> = before
            .match_indices(&edit.old_text)
            .map(|(index, _)| index)
            .collect();
        return review_hunks(before, &edit.old_text, &edit.new_text, &offsets);
    }
    preview_hunks(before, after)
}

fn review_hunks(text: &str, old: &str, new: &str, offsets: &[usize]) -> Result<Vec<Hunk>> {
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    for &offset in offsets {
        let start = text[..offset].rfind('\n').map_or(0, |index| index + 1);
        let replaced_end = offset + old.len();
        let end = text[replaced_end..]
            .find('\n')
            .map_or(text.len(), |index| replaced_end + index + 1);
        if let Some(last) = ranges.last_mut().filter(|last| start <= last.1) {
            last.1 = last.1.max(end);
        } else {
            ranges.push((start, end));
        }
    }
    let mut budget = MAX_HUNK_BYTES;
    ranges
        .into_iter()
        .map(|(start, end)| {
            let before = &text[start..end];
            let mut cursor = start;
            let mut after = String::new();
            for &offset in offsets
                .iter()
                .filter(|&&offset| (start..end).contains(&offset))
            {
                after.push_str(&text[cursor..offset]);
                after.push_str(new);
                cursor = offset + old.len();
            }
            after.push_str(&text[cursor..end]);
            budget = budget
                .checked_sub(before.len() + after.len())
                .ok_or("The exact preview is too large to review. Propose a smaller edit.")?;
            Ok(Hunk {
                line: text[..start].bytes().filter(|&b| b == b'\n').count() + 1,
                before: before.into(),
                after,
            })
        })
        .collect()
}

pub(super) fn preview_hunks(before: &str, after: &str) -> Result<Vec<Hunk>> {
    let mut before_lines: Vec<_> = before.split_inclusive('\n').collect();
    let mut after_lines: Vec<_> = after.split_inclusive('\n').collect();
    let leading = before_lines
        .iter()
        .zip(&after_lines)
        .take_while(|(left, right)| left == right)
        .count();
    before_lines.drain(..leading);
    after_lines.drain(..leading);
    let trailing = before_lines
        .iter()
        .rev()
        .zip(after_lines.iter().rev())
        .take_while(|(left, right)| left == right)
        .count();
    before_lines.truncate(before_lines.len() - trailing);
    after_lines.truncate(after_lines.len() - trailing);

    let size: usize = before_lines
        .iter()
        .chain(&after_lines)
        .map(|line| line.len())
        .sum();
    if size > MAX_HUNK_BYTES {
        return Err("The exact preview is too large to review. Request a smaller edit.".into());
    }
    Ok(vec![Hunk {
        line: leading + 1,
        before: before_lines.concat(),
        after: after_lines.concat(),
    }])
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Write {
    pub path: String,
    pub text: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Move {
    pub from: String,
    pub to: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Delete {
    pub path: String,
}
