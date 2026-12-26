use super::*;
use std::collections::BTreeSet;

// Keep punctuation meaningful (C, C# and C++ are different tags).
fn label(raw: &str) -> String {
    raw.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace(['‐', '‑'], "-")
}
fn key(raw: &str) -> String {
    label(raw).to_lowercase()
}

impl Bot {
    pub(super) fn merge_tags(&mut self, from: &str, into: &str) -> Result<()> {
        let exists = |name: &str| {
            self.rows
                .iter()
                .any(|r| r.row.groups.iter().any(|g| g == name))
        };
        if self.kind == Kind::Privacy || key(from) == key(into) || !exists(from) || !exists(into) {
            return Err("Choose two different existing tags.".into());
        }
        let source = key(from);
        for target in self.aliases.values_mut() {
            if key(target) == source {
                *target = into.to_owned();
            }
        }
        self.aliases.insert(source, into.to_owned());
        self.normalize_tags();
        Ok(())
    }

    pub(super) fn normalize_tags(&mut self) {
        if self.kind == Kind::Privacy {
            return;
        }
        let mut names = BTreeMap::new();
        for record in &mut self.rows {
            let mut seen = BTreeSet::new();
            record.row.groups.retain_mut(|tag| {
                let name = self
                    .aliases
                    .get(&key(tag))
                    .cloned()
                    .unwrap_or_else(|| label(tag));
                let canonical = names.entry(key(&name)).or_insert(name);
                tag.clone_from(canonical);
                seen.insert(canonical.clone())
            });
        }
    }
}

// Built from this bot's results only. The prompt gets a bounded selection;
// exact matches and explicit aliases still work outside that selection.
#[derive(Default)]
pub(super) struct Vocabulary {
    entries: BTreeMap<String, (String, usize)>,
}
impl Vocabulary {
    pub(super) fn new(bot: &Bot) -> Self {
        let mut vocab = Self::default();
        if bot.kind != Kind::Privacy {
            for tag in bot.rows.iter().flat_map(|r| &r.row.groups) {
                vocab
                    .entries
                    .entry(key(tag))
                    .or_insert_with(|| (tag.clone(), 0))
                    .1 += 1;
            }
        }
        vocab
    }

    pub(super) fn suggestions(&self, task: &str, part: &str) -> String {
        let text = format!("{task} {part}").to_lowercase();
        let words: BTreeSet<_> = text
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .collect();
        let mut ranked: Vec<_> = self
            .entries
            .iter()
            .map(|(name, (tag, count))| {
                let matches = name
                    .split(|c: char| !c.is_alphanumeric())
                    .filter(|w| words.contains(*w))
                    .count();
                (std::cmp::Reverse((matches, *count)), tag)
            })
            .collect();
        ranked.sort_unstable();
        let tags: Vec<_> = ranked
            .into_iter()
            .map(|(_, tag)| tag)
            .filter(|tag| tag.len() <= 100 && !tag.chars().any(char::is_control))
            .take(20)
            .collect();
        json!(tags).to_string()
    }

    pub(super) fn resolve(&self, bot: &Bot, row: &mut Row) {
        if bot.kind == Kind::Privacy {
            return;
        }
        let mut seen = BTreeSet::new();
        row.groups.retain_mut(|tag| {
            let id = key(tag);
            *tag = bot
                .aliases
                .get(&id)
                .or_else(|| self.entries.get(&id).map(|(name, _)| name))
                .cloned()
                .unwrap_or_else(|| label(tag));
            seen.insert(key(tag))
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn aliases_are_transitive_and_privacy_categories_are_isolated() {
        let mut bot=State::default().draft(serde_json::from_value(json!({"name":"Example","task":"Summarize","kind":"custom","notes":false,"schedule":{"mode":"manual"}})).unwrap()).unwrap();
        bot.rows.push(Record {
            path: String::new(),
            hash: String::new(),
            incomplete: false,
            row: Row {
                groups: [
                    " JS ",
                    "js",
                    "JavaScript",
                    "ECMAScript",
                    "C++",
                    "C#",
                    "Sign‑in",
                    "Sign-in",
                ]
                .map(String::from)
                .to_vec(),
                ..Default::default()
            },
        });
        bot.normalize_tags();
        bot.merge_tags("JS", "JavaScript").unwrap();
        bot.merge_tags("JavaScript", "ECMAScript").unwrap();
        assert_eq!(
            bot.rows[0].row.groups,
            ["ECMAScript", "C++", "C#", "Sign-in"]
        );
        let mut row = Row {
            groups: vec!["js".into(), "JavaScript".into()],
            ..Default::default()
        };
        Vocabulary::new(&bot).resolve(&bot, &mut row);
        assert_eq!(row.groups, ["ECMAScript"]);
        bot.kind = Kind::Privacy;
        assert!(bot.merge_tags("C++", "C#").is_err());
        assert_eq!(Vocabulary::new(&bot).suggestions("", ""), "[]");
    }

    #[test]
    fn suggestions_are_bounded_and_prefer_matching_words() {
        let mut vocab = Vocabulary::default();
        for n in 0..30 {
            vocab
                .entries
                .insert(format!("tag{n}"), (format!("Tag{n}"), 10));
        }
        vocab.entries.insert("last".into(), ("Last".into(), 1));
        let labels: Vec<String> =
            serde_json::from_str(&vocab.suggestions("", "The LAST example")).unwrap();
        assert_eq!(labels.len(), 20);
        assert_eq!(labels[0], "Last");
    }
}
