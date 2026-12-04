use super::folder::{valid_component, Folder, Kind, MAX_DEPTH};
use crate::Result;

const MAX_PATTERN_BYTES: usize = 1024;
const MAX_IGNORE_BYTES: usize = 32 * 1024;
const MAX_IGNORE_RULES: usize = 256;
const GENERATED_DIRECTORIES: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "__pycache__",
    ".cache",
    ".next",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".venv",
];

pub(super) struct Glob(Vec<Segment>);

enum Segment {
    Recursive,
    Literal(String),
    Wildcard(Vec<char>),
}

impl Glob {
    pub fn new(pattern: &str) -> Result<Self> {
        let segments: Vec<_> = pattern.split('/').collect();
        if pattern.len() > MAX_PATTERN_BYTES
            || segments.len() > MAX_DEPTH
            || !segments.iter().all(|segment| valid_component(segment))
            || pattern
                .as_bytes()
                .get(..2)
                .is_some_and(|prefix| prefix[0].is_ascii_alphabetic() && prefix[1] == b':')
        {
            return Err("Use a supported glob relative to the linked folder.".into());
        }
        Ok(Self(
            segments
                .into_iter()
                .map(|segment| match segment {
                    "**" => Segment::Recursive,
                    name if name.contains(['*', '?']) => Segment::Wildcard(name.chars().collect()),
                    name => Segment::Literal(name.into()),
                })
                .collect(),
        ))
    }

    pub fn matches(&self, path: &str) -> bool {
        let names: Vec<_> = path.split('/').collect();
        matches_sequence(
            &self.0,
            &names,
            |segment| matches!(segment, Segment::Recursive),
            |segment, name| match segment {
                Segment::Literal(literal) => literal == name,
                Segment::Wildcard(pattern) => {
                    let characters: Vec<_> = name.chars().collect();
                    matches_sequence(
                        pattern,
                        &characters,
                        |character| *character == '*',
                        |pattern, character| *pattern == '?' || pattern == character,
                    )
                }
                Segment::Recursive => unreachable!("Recursive segments are handled by the matcher"),
            },
        )
    }
}

// Backtrack only to the last wildcard. Earlier matches need no reconsideration:
// the last wildcard can consume any extra elements and leaves the same suffix.
fn matches_sequence<P, I>(
    pattern: &[P],
    input: &[I],
    wildcard: impl Fn(&P) -> bool,
    matches: impl Fn(&P, &I) -> bool,
) -> bool {
    let (mut segment, mut item) = (0, 0);
    let mut previous_wildcard = None;
    while let Some(value) = input.get(item) {
        match pattern.get(segment) {
            Some(part) if wildcard(part) => {
                previous_wildcard = Some((segment, item));
                segment += 1;
            }
            Some(part) if matches(part, value) => {
                segment += 1;
                item += 1;
            }
            _ => {
                let Some((position, consumed)) = previous_wildcard else {
                    return false;
                };
                item = consumed + 1;
                segment = position + 1;
                previous_wildcard = Some((position, item));
            }
        }
    }
    pattern[segment..].iter().all(wildcard)
}

#[derive(Default)]
pub(super) struct IgnoreRules(Vec<Rule>);

struct Rule {
    pattern: Glob,
    directory_only: bool,
    basename: bool,
}

impl IgnoreRules {
    pub fn load(folder: &Folder) -> Self {
        match folder.read(".gitignore") {
            Ok(file) => Self::parse(&file.text),
            Err(_) => Self::default(),
        }
    }

    fn parse(text: &str) -> Self {
        let text = if text.len() > MAX_IGNORE_BYTES {
            let prefix = &text[..text.floor_char_boundary(MAX_IGNORE_BYTES)];
            prefix
                .rsplit_once('\n')
                .map_or("", |(complete, _)| complete)
        } else {
            text
        };
        let rules = text
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.starts_with(['#', '!']))
            .filter(|line| !line.contains(['[', ']', '\\']))
            .filter_map(|line| {
                let directory_only = line.ends_with('/');
                let pattern = line.strip_suffix('/').unwrap_or(line);
                let basename = !pattern.contains('/');
                let root_relative = pattern.strip_prefix('/').unwrap_or(pattern);
                Some(Rule {
                    pattern: Glob::new(root_relative).ok()?,
                    directory_only,
                    basename,
                })
            })
            .take(MAX_IGNORE_RULES)
            .collect();
        Self(rules)
    }

    pub fn excludes(&self, path: &str, kind: Kind) -> bool {
        path != "."
            && (path
                .match_indices('/')
                .any(|(index, _)| self.excludes_entry(&path[..index], Kind::Directory))
                || self.excludes_entry(path, kind))
    }

    pub fn excludes_entry(&self, path: &str, kind: Kind) -> bool {
        let basename = path.rsplit('/').next().unwrap_or(path);
        (kind == Kind::Directory
            && GENERATED_DIRECTORIES
                .iter()
                .any(|generated| basename.eq_ignore_ascii_case(generated)))
            || self.0.iter().any(|rule| {
                (!rule.directory_only || kind == Kind::Directory)
                    && rule
                        .pattern
                        .matches(if rule.basename { basename } else { path })
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_recursive_and_single_component_wildcards() {
        let glob = Glob::new("**/report-?.t*t").unwrap();
        for path in ["report-é.txt", "a/report-1.txt", "a/b/report-2.txt"] {
            assert!(glob.matches(path), "{path}");
        }
        for path in ["a/report-11.txt", "a/report-/.txt", "a/report-1.txt/sub"] {
            assert!(!glob.matches(path), "{path}");
        }
        assert!(!Glob::new("a/*").unwrap().matches("a/b/c"));
        assert!(Glob::new("a/**/b/**/c").unwrap().matches("a/x/b/x/y/c"));
        assert!(Glob::new("a/**/b/**/c").unwrap().matches("a/b/c"));
    }

    #[test]
    fn glob_rejects_paths_outside_the_root_and_excess_depth() {
        for pattern in [
            "",
            "/a/**",
            "../*",
            "x/../*",
            "x/./*",
            "x//y",
            "C:/a",
            "x\\a",
            "a/\u{202e}*",
            "x/y/z/a/b/c/d/e/f/g/h/i/j",
        ] {
            assert!(Glob::new(pattern).is_err(), "{pattern}");
        }
    }

    #[test]
    fn ignore_patterns_support_simple_gitignore_scopes() {
        let rules = IgnoreRules::parse(
            "\n # comment\n*.tmp\n/root.log\nonly-at-root/*.txt\nprivate/\ncache/*\n!keep.tmp\nfile[12]\n",
        );
        for path in [
            "root.log",
            "nested/result.tmp",
            "only-at-root/a.txt",
            "inside/private/a.txt",
            "cache/nested/child",
            "inside/node_modules/readme.txt",
            "keep.tmp",
        ] {
            assert!(rules.excludes(path, Kind::File), "{path}");
        }
        for path in [
            "nested/root.log",
            "nested/only-at-root/a.txt",
            "file1",
            "private",
        ] {
            assert!(!rules.excludes(path, Kind::File), "{path}");
        }
    }
}
