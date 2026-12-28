use super::super::folder::{self, Folder, Walk};
use super::*;
use crate::attachments::{self, Attachment, ExtractedFile};
use sha2::{Digest, Sha256};
use std::path::Path;

#[derive(Clone, Serialize, Deserialize, PartialEq)]
struct Grant {
    root: PathBuf,
    identity: (u64, u64),
    file: Option<String>,
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub(super) struct Source(Vec<Grant>);
pub(super) struct Input {
    pub key: String,
    pub name: String,
    root: usize,
}
pub(super) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

impl Source {
    pub fn validate(&self) -> Result<()> {
        if self.0.is_empty()
            || self.0.iter().any(|g| {
                !g.root.is_absolute()
                    || (!self.folder() && !g.file.as_deref().is_some_and(folder::allowed_name))
            })
        {
            return Err("Invalid bot source. Choose files again.".into());
        }
        Ok(())
    }
    pub fn folder(&self) -> bool {
        self.0.len() == 1 && self.0[0].file.is_none()
    }
    pub fn reference_label(&self) -> Value {
        if self.0.len() == 1 {
            if let Some(name) = &self.0[0].file {
                return json!({"folder":false,"name":name});
            }
        }
        self.label()
    }
    pub fn label(&self) -> Value {
        let name = if self.folder() {
            self.0[0]
                .root
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string()
        } else {
            format!("{} attached files", self.0.len())
        };
        json!({"folder":self.folder(),"name":name})
    }
    pub fn root(&self, runtime: &Runtime, index: usize) -> Result<Folder> {
        let grant = self.0.get(index).ok_or("Choose files again.")?;
        let (folder, _) = runtime
            .open_file_tool_folder(&grant.root)
            .map_err(|_| FOLDER_UNAVAILABLE)?;
        if folder.identity() != grant.identity || folder.path() != grant.root {
            return Err(FOLDER_CHANGED.into());
        }
        Ok(folder)
    }
    pub fn scan(&self, runtime: &Runtime) -> Result<Vec<Input>> {
        let mut files = Vec::new();
        if self.folder() {
            let folder = self.root(runtime, 0)?;
            let mut walk = Walk::default();
            let mut pending = vec![".".to_string()];
            while let Some(dir) = pending.pop() {
                for entry in folder.entries(&dir, &mut walk)? {
                    let path = folder::join_relative(&dir, &entry.name);
                    if path.eq_ignore_ascii_case("Straggler notes")
                        || entry.name.eq_ignore_ascii_case(".local-delegation.json")
                    {
                        continue;
                    }
                    match entry.kind {
                        folder::Kind::Directory => pending.push(path),
                        folder::Kind::File => files.push(Input {
                            key: path.clone(),
                            name: path,
                            root: 0,
                        }),
                    }
                }
                if walk.truncated {
                    return Err("Folder scan incomplete. Choose a smaller or shallower folder. Previous results were kept.".into());
                }
            }
        } else {
            for (root, grant) in self.0.iter().enumerate() {
                let name = grant.file.clone().ok_or("Invalid attachment.")?;
                files.push(Input {
                    key: format!("{root}/{name}"),
                    name,
                    root,
                });
            }
        }
        Ok(files)
    }
    // A sample key only identifies a file inside a freshly enumerated grant.
    // Probe extraction in order and never send rejected candidates to the model.
    pub fn samples(
        &self,
        runtime: &Runtime,
        security: bool,
        selected: Option<&str>,
    ) -> Result<Vec<Input>> {
        let mut inputs = self.scan(runtime)?;
        inputs.retain(|input| {
            let lower = input.name.to_ascii_lowercase();
            supported_extension(&lower).is_some()
                && (!self.folder()
                    || !lower.split('/').any(|part| {
                        part.starts_with('.')
                            || matches!(
                                part,
                                "node_modules"
                                    | "target"
                                    | "dist"
                                    | "build"
                                    | "vendor"
                                    | "__pycache__"
                                    | "coverage"
                                    | "package-lock.json"
                                    | "pnpm-lock.yaml"
                                    | "composer.lock"
                                    | "tsconfig.json"
                                    | "settings.json"
                                    | "config.json"
                                    | "package.json"
                                    | "cargo.toml"
                            )
                            || part.ends_with(".min.js")
                            || part.ends_with(".local.json")
                    }))
                && selected.is_none_or(|key| digest(input.key.as_bytes()) == key)
        });
        if security {
            inputs.sort_by_key(|i| {
                matches!(
                    supported_extension(&i.name).as_deref(),
                    Some(
                        "md" | "txt"
                            | "csv"
                            | "pdf"
                            | "docx"
                            | "pptx"
                            | "xlsx"
                            | "toml"
                            | "json"
                            | "yaml"
                            | "yml"
                            | "ini"
                            | "log"
                            | "tsv"
                    )
                )
            });
        }
        let mut candidates = inputs.into_iter();
        for input in candidates.by_ref() {
            let check = self
                .bytes(runtime, &input)
                .and_then(|data| extract(&input.name, &data));
            if selected.is_some() {
                check?;
            } else if check.is_err() {
                continue;
            }
            return Ok(std::iter::once(input).chain(candidates).collect());
        }
        Err("No readable sample found. Choose another source or attach a supported file.".into())
    }
    pub(super) fn reference_text(&self, runtime: &Runtime, input: &Input) -> Result<String> {
        let ext = supported_extension(&input.name).ok_or("Unsupported reference format.")?;
        let source = self
            .root(runtime, input.root)?
            .read_bytes(&input.name, attachments::import_limit(&ext))?;
        let text = attachments::import_text(&ext, &source.bytes)?;
        if text.trim().is_empty() || text.contains('\0') {
            return Err("No readable reference text.".into());
        }
        Ok(text)
    }
    pub fn bytes(&self, runtime: &Runtime, input: &Input) -> Result<Vec<u8>> {
        let root = self.root(runtime, input.root)?;
        Ok(root
            .read_bytes(&input.name, attachments::MAX_FILE_BYTES)?
            .bytes)
    }
}
pub(super) fn html(name: &str) -> bool {
    matches!(
        supported_extension(name).as_deref(),
        Some("html" | "htm" | "xhtml")
    )
}
fn supported_extension(name: &str) -> Option<String> {
    let ext = Path::new(name)
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    if !attachments::document_supported(&ext)
        && !matches!(
            ext.as_str(),
            "htm"
                | "xhtml"
                | "tsx"
                | "jsx"
                | "css"
                | "mjs"
                | "rb"
                | "swift"
                | "kt"
                | "php"
                | "cs"
                | "vue"
                | "svelte"
                | "scala"
                | "lua"
                | "r"
                | "tex"
        )
    {
        return None;
    }
    Some(ext)
}
pub(super) fn extract(name: &str, bytes: &[u8]) -> Result<String> {
    let ext = supported_extension(name)
        .ok_or("Unsupported format. Choose text, code, PDF, DOCX, XLSX or PPTX.")?;
    let text =
        attachments::extract_linked_text(&ext, bytes, &CancellationToken::new()).map_err(|_| {
            "Cannot extract readable text. Check the format, document protection or size."
        })?;
    if text.trim().is_empty() || text.contains('\0') {
        return Err("No readable text. Scans require text recognition.".into());
    }
    Ok(text)
}
impl Runtime {
    pub fn bot_pick(&self, paths: Vec<PathBuf>, directory: bool) -> Result<Value> {
        if paths.is_empty() || directory && paths.len() != 1 {
            return Err("Choose a folder or files.".into());
        }
        let mut grants = Vec::new();
        for path in paths {
            let (parent, file) = if directory {
                (path.as_path(), None)
            } else {
                let name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .filter(|n| folder::allowed_name(n))
                    .ok_or("Choose an unprotected file.")?;
                (
                    path.parent().ok_or("Missing parent.")?,
                    Some(name.to_string()),
                )
            };
            let (root, _) = self.open_file_tool_folder(parent)?;
            if let Some(name) = &file {
                if root.kind(name)? != folder::Kind::File {
                    return Err("Select regular files only.".into());
                }
            }
            let grant = Grant {
                root: root.path().to_owned(),
                identity: root.identity(),
                file,
            };
            if !grants.contains(&grant) {
                grants.push(grant)
            }
        }
        let source = Source(grants);
        let key = Uuid::new_v4();
        let mut state = self.bots.lock()?;
        let result =
            json!({"key":key,"source":source.label(),"reference":source.reference_label()});
        if state.picks.len() >= 128 {
            return Err("Too many pending selections. Save a bot or restart Straggler.".into());
        }
        state.picks.insert(key, source);
        Ok(result)
    }
    pub(super) fn bot_open(&self, bot: &Bot, record: &Record) -> Result<Value> {
        let source = bot.source.as_ref().ok_or("Choose files.")?;
        let input = source
            .scan(self)?
            .into_iter()
            .find(|f| f.key == record.path)
            .ok_or("File missing.")?;
        let bytes = source.bytes(self, &input)?;
        if digest(&bytes) != record.hash {
            return Err("The file changed. Run the bot again.".into());
        }
        let text = extract(&input.name, &bytes)?;
        // Never hand untrusted files to an executable or a browser.
        if bot.kind == Kind::Privacy {
            return Ok(json!(super::inference::masked(&text)));
        }
        Ok(json!(text))
    }
    pub(super) fn bot_chat(&self, row: &Row) -> Result<Value> {
        let text = format!(
            "{}\n{}\n{}\n{}\n{}\n{}",
            row.name,
            row.answer,
            row.reason,
            row.quote,
            row.location,
            serde_json::to_string(&row.values).map_err(|e| e.to_string())?
        );
        let attachment = Attachment {
            id: Uuid::new_v4(),
            name: "Bot result.txt".into(),
            extension: "txt".into(),
            size: text.len() as u64,
            text: text.clone(),
            image: None,
        };
        let now = timestamp_millis();
        let chat:crate::history::Conversation=serde_json::from_value(json!({"id":Uuid::new_v4(),"title":"Straggler Bot","createdAt":now,"updatedAt":now,"localFiles":true,"messages":[],"attachments":[attachment]})).map_err(|e|e.to_string())?;
        self.history.create_with_originals(
            &chat,
            &BTreeMap::from([(
                attachment.id,
                ExtractedFile {
                    attachment,
                    original: text.into_bytes(),
                },
            )]),
        )?;
        Ok(json!(chat))
    }
}

pub(super) fn write_note(root: &Folder, bot: &mut Bot, name: &str, text: &str) -> Result<()> {
    let path = format!("Straggler notes/{name}.md");
    let snapshot = root.snapshot(&path)?;
    if let Some(old) = &snapshot {
        if old
            .text
            .as_ref()
            .is_none_or(|t| Some(&digest(t.as_bytes())) != bot.note_hashes.get(&path))
        {
            return Err("Existing or edited note preserved.".into());
        }
    }
    if snapshot.is_some() && bot.note_hashes.get(&path) == Some(&digest(text.as_bytes())) {
        return Ok(());
    }
    root.verify_root_path()
        .map_err(|_| "The selected folder moved. Choose it again.")?;
    root.write(&path, text, snapshot.as_ref().map(|s| &s.version))?;
    bot.note_hashes.insert(path, digest(text.as_bytes()));
    Ok(())
}
