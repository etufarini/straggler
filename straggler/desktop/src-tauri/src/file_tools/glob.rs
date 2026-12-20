use super::folder::{valid_component, Folder, Kind, MAX_DEPTH};
use crate::Result;
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use std::collections::HashMap;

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
    Extended(GlobSet),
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
                .map(|segment| {
                    Ok(match segment {
                        "**" => Segment::Recursive,
                        name if name.contains(['[', '{']) => {
                            let error = "Use a valid character class or brace pattern.";
                            let glob = GlobBuilder::new(name)
                                .literal_separator(true)
                                .build()
                                .map_err(|_| error)?;
                            Segment::Extended(
                                GlobSetBuilder::new().add(glob).build().map_err(|_| error)?,
                            )
                        }
                        // Preserve the existing single Unicode character semantics of '?'.
                        name if name.contains(['*', '?']) => {
                            Segment::Wildcard(name.chars().collect())
                        }
                        name => Segment::Literal(name.into()),
                    })
                })
                .collect::<Result<Vec<_>>>()?,
        ))
    }

    pub fn matches(&self, path: &str) -> bool {
        let names: Vec<_> = path.split('/').collect();
        matches_sequence(
            &self.0,
            &names,
            |segment| matches!(segment, Segment::Recursive),
            |segment, name| match segment {
                Segment::Extended(set) => set.is_match(name),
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

// Read through Folder only. Never let a filesystem walker read global Git
// configuration, follow a link, or reach a parent of the granted directory.
#[derive(Default)]
pub(super) struct IgnoreRules {
    directories: HashMap<String, Gitignore>,
    bytes: usize,
}

impl IgnoreRules {
    fn load(&mut self, folder: &Folder, directory: &str) -> Result<()> {
        if self.directories.contains_key(directory) {
            return Ok(());
        }
        let path = super::folder::join_relative(directory, ".gitignore");
        let mut builder = GitignoreBuilder::new("");
        if let Ok(Some(preview)) = folder.text_preview(&path, MAX_IGNORE_BYTES) {
            let error =
                "Ignore rules exceed the scan limit. Narrow the folder or read an exact path.";
            if preview.truncated || self.bytes + preview.text.len() > 256 * 1024 {
                return Err(error.into());
            }
            for (index, line) in preview
                .text
                .lines()
                .filter(|line| !line.is_empty() && !line.starts_with('#'))
                .enumerate()
            {
                if index >= MAX_IGNORE_RULES || line.len() > MAX_PATTERN_BYTES {
                    return Err(error.into());
                }
                // Git skips malformed patterns. Keep the remaining valid rules.
                let _ = builder.add_line(None, line);
            }
            self.bytes += preview.text.len();
        }
        let matcher = builder
            .build()
            .map_err(|_| "Cannot compile the folder's ignore rules.")?;
        self.directories.insert(directory.to_owned(), matcher);
        Ok(())
    }

    pub fn excludes(&mut self, folder: &Folder, path: &str, kind: Kind) -> Result<bool> {
        if path == "." {
            return Ok(false);
        }
        // An excluded directory cannot be reopened by a negation below it.
        for (index, _) in path.match_indices('/') {
            if self.excludes_entry(folder, &path[..index], Kind::Directory)? {
                return Ok(true);
            }
        }
        self.excludes_entry(folder, path, kind)
    }

    pub fn excludes_entry(&mut self, folder: &Folder, path: &str, kind: Kind) -> Result<bool> {
        let directory = kind == Kind::Directory;
        let basename = path.rsplit('/').next().unwrap_or(path);
        if directory
            && GENERATED_DIRECTORIES
                .iter()
                .any(|name| basename.eq_ignore_ascii_case(name))
        {
            return Ok(true);
        }
        let mut current = path;
        loop {
            let parent = current.rsplit_once('/').map_or(".", |(parent, _)| parent);
            self.load(folder, parent)?;
            let relative = if parent == "." {
                path
            } else {
                &path[parent.len() + 1..]
            };
            let matched = self.directories[parent].matched(relative, directory);
            if !matched.is_none() || parent == "." {
                return Ok(matched.is_ignore());
            }
            current = parent;
        }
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
        let root = tempfile::tempdir().unwrap();
        let (folder, _) = Folder::open(root.path(), root.path().parent().unwrap(), &[]).unwrap();
        std::fs::create_dir(root.path().join("nested")).unwrap();
        std::fs::write(root.path().join(".gitignore"),
            "\n# comment\n*.tmp\n/root.log\nonly-at-root/*.txt\nprivate/\ncache/*\n!keep.tmp\nfile[12]\n\\#name\n!private/a.txt\n!node_modules/\n").unwrap();
        std::fs::write(
            root.path().join("nested/.gitignore"),
            "!allow.tmp\n/local.txt\n",
        )
        .unwrap();
        let mut rules = IgnoreRules::default();
        for path in [
            "root.log",
            "nested/result.tmp",
            "only-at-root/a.txt",
            "inside/private/a.txt",
            "cache/nested/child",
            "inside/node_modules/readme.txt",
            "file1",
            "#name",
            "nested/local.txt",
            "private/a.txt",
        ] {
            assert!(rules.excludes(&folder, path, Kind::File).unwrap(), "{path}");
        }
        for path in [
            "nested/root.log",
            "nested/only-at-root/a.txt",
            "keep.tmp",
            "private",
            "nested/allow.tmp",
            "nested/deeper/local.txt",
        ] {
            assert!(
                !rules.excludes(&folder, path, Kind::File).unwrap(),
                "{path}"
            );
        }
        let pattern = Glob::new("**/file[0-9].{rs,ts}").unwrap();
        assert!(pattern.matches("a/file3.rs"));
        assert!(!pattern.matches("a/file3.js"));
    }
}
