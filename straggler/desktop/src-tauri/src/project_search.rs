mod hybrid;
mod retrieval;
mod structure;
use retrieval::ranked_passages;

use crate::{history::Conversation, projects::Project, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};

use tantivy::{
    collector::{DocSetCollector, TopDocs},
    query::{BooleanQuery, Occur, Query, TermQuery},
    schema::{Field, IndexRecordOption, Schema, TextFieldIndexing, TextOptions, Value, STORED},
    tokenizer::{Language, LowerCaser, SimpleTokenizer, Stemmer, TextAnalyzer},
    DocAddress, Index, Searcher, TantivyDocument, Term,
};
use uuid::Uuid;

type Fingerprint = sha2::digest::Output<Sha256>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Passage {
    pub n: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conversation_id: Option<Uuid>,
    pub file_id: Uuid,
    pub name: String,
    pub section: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<usize>,
    pub text: String,
}

const LANGUAGES: &[(&str, Language)] = &[
    ("ara", Language::Arabic),
    ("dan", Language::Danish),
    ("nld", Language::Dutch),
    ("eng", Language::English),
    ("fin", Language::Finnish),
    ("fra", Language::French),
    ("deu", Language::German),
    ("ell", Language::Greek),
    ("hun", Language::Hungarian),
    ("ita", Language::Italian),
    ("nob", Language::Norwegian),
    ("por", Language::Portuguese),
    ("ron", Language::Romanian),
    ("rus", Language::Russian),
    ("spa", Language::Spanish),
    ("swe", Language::Swedish),
    ("tam", Language::Tamil),
    ("tur", Language::Turkish),
];

fn language(text: &str) -> &'static str {
    whatlang::detect(text)
        .filter(|info| info.is_reliable())
        .map(|info| info.lang().code())
        .filter(|code| LANGUAGES.iter().any(|(name, _)| name == code))
        .unwrap_or("plain")
}

type LanguageFields = Vec<(&'static str, Field)>;

fn schema() -> (Schema, Field, Field, LanguageFields) {
    let mut builder = Schema::builder();
    let file = builder.add_text_field("file", tantivy::schema::STRING);
    let stored = builder.add_text_field("passage", STORED);
    let fields = std::iter::once("plain")
        .chain(LANGUAGES.iter().map(|(code, _)| *code))
        .map(|code| {
            (
                code,
                builder.add_text_field(
                    code,
                    TextOptions::default().set_indexing_options(
                        TextFieldIndexing::default()
                            .set_tokenizer(code)
                            .set_index_option(IndexRecordOption::WithFreqs),
                    ),
                ),
            )
        })
        .collect();
    (builder.build(), file, stored, fields)
}

fn register_analyzers(index: &Index) {
    index.tokenizers().register(
        "plain",
        TextAnalyzer::builder(SimpleTokenizer::default())
            .filter(LowerCaser)
            .build(),
    );
    for (code, language) in LANGUAGES {
        index.tokenizers().register(
            code,
            TextAnalyzer::builder(SimpleTokenizer::default())
                .filter(LowerCaser)
                .filter(Stemmer::new(*language))
                .build(),
        );
    }
}

// Keep the sidebar's fixed windows independent of retrieval section numbering.
fn sections(text: &str, structured: bool) -> impl Iterator<Item = &str> {
    page_sections(text, structured).map(|(_, part)| part)
}

fn page_sections(text: &str, structured: bool) -> impl Iterator<Item = (Option<usize>, &str)> {
    let paged = structured && text.contains('\x0c');
    text.split(move |c| paged && c == '\x0c')
        .enumerate()
        .flat_map(move |(n, page)| {
            windows(page, structured).map(move |part| (paged.then_some(n + 1), part))
        })
}

fn windows(mut text: &str, structured: bool) -> impl Iterator<Item = &str> {
    std::iter::from_fn(move || {
        if text.is_empty() {
            return None;
        }
        let Some((limit, _)) = text.char_indices().nth(3200) else {
            return Some(std::mem::take(&mut text));
        };
        let window = &text[..limit];
        let tail = window.char_indices().rev().nth(799).unwrap().0;
        // Prefer a paragraph, then a line (code, rows and lists), then a sentence.
        let boundary = structured
            .then(|| {
                // Keep the next heading, declaration or record with its body.
                let tail_text = &window[tail..];
                if let Some((pos, _)) =
                    tail_text.rmatch_indices(['\n', '\u{c}']).find(|(pos, c)| {
                        *c == "\u{c}"
                            || tail_text[pos + 1..]
                                .lines()
                                .next()
                                .is_some_and(structure::block)
                    })
                {
                    return Some(tail + pos + 1);
                }
                ["\n\n", "\n", ". ", "! ", "? ", " "]
                    .into_iter()
                    .find_map(|separator| {
                        tail_text
                            .rfind(separator)
                            .map(|pos| tail + pos + separator.len())
                    })
            })
            .flatten();
        let end = boundary.unwrap_or(limit);
        let part = &text[..end];
        let start = part.char_indices().rev().nth(399).unwrap().0;
        let overlap = if boundary.is_some() {
            // Keep a complete trailing line where possible, without cutting a word.
            part[start..]
                .trim_end()
                .find('\n')
                .or_else(|| part[start..].find(' '))
                .map_or(end, |offset| start + offset + 1)
        } else {
            start
        };
        text = &text[overlap..];
        Some(part)
    })
}

#[derive(Clone, Copy, Deserialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum SearchMode {
    #[default]
    Lookup,
    Overview,
    Compare,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchSelection {
    #[serde(skip)]
    hybrid: hybrid::Plan,
    file_ids: HashSet<Uuid>,
    mode: SearchMode,
}

#[derive(Serialize)]
struct SearchDocument<'a> {
    id: Uuid,
    text: &'a str,
}

#[derive(Serialize, Deserialize)]
struct IndexedPassage {
    #[serde(default)]
    page: Option<usize>,
    language: String,
    id: Uuid,
    section: usize,
    text: String,
}

struct PassageIndex {
    index: Index,
    file: Field,
    stored: Field,
    fields: LanguageFields,
}

impl PassageIndex {
    fn open(
        directory: Option<&Path>,
        documents: &[SearchDocument<'_>],
        structured: bool,
    ) -> Result<Self> {
        let (schema, file, stored, fields) = schema();
        let (index, marker) = if let Some(directory) = directory {
            let fingerprint = format!("page-sections:{:x}", fingerprint(documents)?);
            let path = directory.join("fingerprint");
            if let Ok(index) = Index::open_in_dir(directory) {
                if index.schema() == schema {
                    let current = fs::read_to_string(&path).ok().as_deref() == Some(&fingerprint);
                    (index, (!current).then_some((path, fingerprint)))
                } else {
                    (
                        recreate_index(directory, schema)?,
                        Some((path, fingerprint)),
                    )
                }
            } else {
                (
                    recreate_index(directory, schema)?,
                    Some((path, fingerprint)),
                )
            }
        } else {
            (Index::create_in_ram(schema), None)
        };
        register_analyzers(&index);
        let result = Self {
            index,
            file,
            stored,
            fields,
        };
        if directory.is_none() || marker.is_some() {
            result.rebuild(documents, structured)?;
        }
        if let Some((path, value)) = marker {
            crate::files::write_atomic(&path, value.as_bytes())?;
        }
        Ok(result)
    }

    fn rebuild(&self, documents: &[SearchDocument<'_>], structured: bool) -> Result<()> {
        let mut writer = self
            .index
            .writer_with_num_threads::<TantivyDocument>(1, 20_000_000)
            .map_err(|e| e.to_string())?;
        writer.delete_all_documents().map_err(|e| e.to_string())?;
        for source in documents {
            let sample: String = source.text.chars().take(16000).collect();
            let code = language(&sample);
            let field = self
                .fields
                .iter()
                .find(|(name, _)| *name == code)
                .unwrap()
                .1;
            for (section, (page, text)) in page_sections(source.text, structured).enumerate() {
                let passage = IndexedPassage {
                    page,
                    language: code.into(),
                    id: source.id,
                    section: section + 1,
                    text: text.into(),
                };
                let mut document = TantivyDocument::default();
                document.add_text(self.file, source.id.to_string());
                document.add_text(field, &passage.text);
                document.add_text(
                    self.stored,
                    serde_json::to_string(&passage).map_err(|e| e.to_string())?,
                );
                writer.add_document(document).map_err(|e| e.to_string())?;
            }
        }
        writer.commit().map_err(|e| e.to_string())?;
        writer.wait_merging_threads().map_err(|e| e.to_string())
    }

    fn query(&self, query: &str, require_all: bool) -> Result<Option<BooleanQuery>> {
        let mut terms = Vec::<(Occur, Box<dyn Query>)>::new();
        for (_, field) in &self.fields {
            let mut analyzer = self
                .index
                .tokenizer_for_field(*field)
                .map_err(|e| e.to_string())?;
            let mut tokens = analyzer.token_stream(query);
            let mut seen = HashSet::new();
            let mut field_terms = Vec::<Box<dyn Query>>::new();
            tokens.process(&mut |token| {
                if !require_all && field_terms.len() >= 64 {
                    return;
                }
                if seen.insert(token.text.clone()) {
                    field_terms.push(Box::new(TermQuery::new(
                        Term::from_field_text(*field, &token.text),
                        IndexRecordOption::WithFreqs,
                    )));
                }
            });
            if require_all && field_terms.len() > 1 {
                terms.push((
                    Occur::Should,
                    Box::new(BooleanQuery::intersection(field_terms)),
                ));
            } else {
                terms.extend(field_terms.into_iter().map(|term| (Occur::Should, term)));
            }
        }
        Ok((!terms.is_empty()).then(|| BooleanQuery::new(terms)))
    }

    fn read(&self, searcher: &Searcher, address: DocAddress) -> Result<IndexedPassage> {
        let document: TantivyDocument = searcher.doc(address).map_err(|e| e.to_string())?;
        let encoded = document
            .get_first(self.stored)
            .and_then(|value| value.as_str())
            .ok_or("Invalid derived search passage")?;
        serde_json::from_str(encoded).map_err(|e| e.to_string())
    }
}

fn recreate_index(directory: &Path, schema: Schema) -> Result<Index> {
    if directory.exists() {
        fs::remove_dir_all(directory).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    Index::create_in_dir(directory, schema).map_err(|e| e.to_string())
}

fn fingerprint(documents: &[SearchDocument<'_>]) -> Result<Fingerprint> {
    let mut digest = Sha256::new();
    for doc in documents {
        digest.update(doc.id.as_bytes());
        digest.update((doc.text.len() as u64).to_le_bytes());
        digest.update(doc.text.as_bytes());
    }
    Ok(digest.finalize())
}

pub fn search(
    directory: &Path,
    project: &Project,
    query: &str,
    budget: usize,
) -> Result<Vec<Passage>> {
    search_selected(directory, project, query, budget, None)
}

pub(super) fn search_selected(
    directory: &Path,
    project: &Project,
    query: &str,
    budget: usize,
    selection: Option<&SearchSelection>,
) -> Result<Vec<Passage>> {
    search_project(directory, project, query, budget, selection)
        .map_err(|error| format!("Cannot search project files: {error}"))
}

fn search_project(
    directory: &Path,
    project: &Project,
    query: &str,
    budget: usize,
    selection: Option<&SearchSelection>,
) -> Result<Vec<Passage>> {
    if budget == 0 {
        return Ok(Vec::new());
    }
    let included = project.files.iter().filter(|file| file.included);
    let files: HashMap<_, _> = included
        .clone()
        .map(|file| (file.id, file.name.as_str()))
        .collect();
    let documents: Vec<_> = included
        .map(|file| SearchDocument {
            id: file.id,
            text: &file.text,
        })
        .collect();
    let index = PassageIndex::open(Some(directory), &documents, true)?;
    ranked_passages(
        &index,
        SourceScope::Project(project.id),
        &files,
        &documents,
        selection,
        query,
        budget,
    )
}

#[derive(Clone, Copy)]
enum SourceScope {
    Project(Uuid),
    Attachment(Uuid),
}

#[derive(PartialEq, Eq)]
struct ReferenceQuery {
    bot: Uuid,
    scope: crate::embedding::Scope,
    generation: Option<(Uuid, u64)>,
    digest: Fingerprint,
}

/// A run-scoped index, independent of chat and project storage.
pub(crate) struct ReferenceIndex {
    recent: std::sync::Mutex<std::collections::VecDeque<(ReferenceQuery, Vec<Passage>)>>,
    pub(crate) task: tokio::sync::OnceCell<(Vec<Passage>, bool)>,
    vectors: tokio::sync::OnceCell<Option<crate::embedding::Prepared>>,
    index: std::sync::OnceLock<Result<PassageIndex>>,
    pub fingerprint: String,
    files: Vec<(Uuid, String, String)>,
}
impl ReferenceIndex {
    pub(crate) fn new(documents: Vec<(String, String)>) -> Option<Self> {
        if documents.is_empty() {
            return None;
        }
        let files: Vec<_> = documents
            .into_iter()
            .enumerate()
            .map(|(i, (name, text))| (Uuid::from_u128(i as u128 + 1), name, text))
            .collect();
        // Hash length-delimited fields without copying the corpus. Change the
        // version when selection rules change so old rankings are reconsidered.
        let mut hash = Sha256::new();
        hash.update(b"bot-lookup-page-sections");
        for (_, name, text) in &files {
            for field in [name, text] {
                hash.update((field.len() as u64).to_le_bytes());
                hash.update(field.as_bytes());
            }
        }
        Some(Self {
            recent: Default::default(),
            task: Default::default(),
            vectors: Default::default(),
            index: Default::default(),
            fingerprint: format!("{:x}", hash.finalize()),
            files,
        })
    }

    fn documents(files: &[(Uuid, String, String)]) -> Vec<SearchDocument<'_>> {
        files
            .iter()
            .map(|(id, _, text)| SearchDocument { id: *id, text })
            .collect()
    }

    pub(crate) async fn search(
        &self,
        id: Uuid,
        query: &str,
        session: Option<&crate::embedding::Session>,
        scope: crate::embedding::Scope,
    ) -> Result<(Vec<Passage>, bool)> {
        // A sample may recur across files or match the whole document query.
        // Cache only successful lookups, scoped to this immutable run snapshot.
        let key = ReferenceQuery {
            bot: id,
            scope,
            generation: session.map(crate::embedding::Session::query_generation),
            digest: Sha256::digest(query.as_bytes()),
        };
        let recent = || self.recent.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, hits)) = recent().iter().find(|(k, _)| k == &key) {
            return Ok((hits.clone(), session.is_some()));
        }
        if session.is_some()
            && self
                .files
                .iter()
                .map(|(_, _, text)| text.len())
                .sum::<usize>()
                > hybrid::FULL_INDEX_BYTES
        {
            let selection = SearchSelection {
                file_ids: self.files.iter().map(|f| f.0).collect(),
                mode: SearchMode::Lookup,
                hybrid: hybrid::Plan::Off,
            };
            return hybrid::search(session, scope, query, Some(selection), |selected| {
                self.lookup(id, query, selected)
            })
            .await;
        }
        // This private corpus is immutable for one run. Prepare it once, even for many files.
        let mut hits = None;
        if let Some(engine) = session {
            let prepared = self
                .vectors
                .get_or_init(|| async {
                    let docs = Self::documents(&self.files);
                    let chunks = hybrid::chunks(&docs.iter().collect::<Vec<_>>());
                    engine.prepare_bot(scope, chunks).await
                })
                .await;
            if let Some(prepared) = prepared {
                hits = engine.rank_bot(prepared, query).await;
            }
        }
        let used = hits.is_some();
        let selection = hits.map(|hits| SearchSelection {
            file_ids: self.files.iter().map(|f| f.0).collect(),
            mode: SearchMode::Lookup,
            hybrid: hybrid::Plan::Immutable(hits),
        });
        let passages = self.lookup(id, query, selection.as_ref())?;
        if session.is_none()
            || used && key.generation == session.map(crate::embedding::Session::query_generation)
        {
            let mut entries = recent();
            if entries.len() >= 32 {
                entries.pop_front();
            }
            entries.push_back((key, passages.clone()));
        }
        Ok((passages, used))
    }
    fn lookup(
        &self,
        id: Uuid,
        query: &str,
        selection: Option<&SearchSelection>,
    ) -> Result<Vec<Passage>> {
        let names = self
            .files
            .iter()
            .map(|(id, name, _)| (*id, name.as_str()))
            .collect();
        let documents = Self::documents(&self.files);
        // Unchanged incremental runs never need a writer or a Tantivy reader.
        let index = self
            .index
            .get_or_init(|| PassageIndex::open(None, &documents, true))
            .as_ref()
            .map_err(Clone::clone)?;
        ranked_passages(
            index,
            SourceScope::Attachment(id),
            &names,
            &documents,
            selection,
            query,
            1536,
        )
    }
}

#[derive(Default)]
struct MemoryPassageIndex {
    index: Option<(Fingerprint, PassageIndex)>,
}

impl MemoryPassageIndex {
    fn get(&mut self, documents: &[SearchDocument<'_>], structured: bool) -> Result<&PassageIndex> {
        let key = fingerprint(documents)?;
        if self
            .index
            .as_ref()
            .is_none_or(|(previous, _)| *previous != key)
        {
            self.index = Some((key, PassageIndex::open(None, documents, structured)?));
        }
        Ok(&self.index.as_ref().unwrap().1)
    }
}

#[derive(Default)]
pub(crate) struct AttachmentIndex {
    cache: MemoryPassageIndex,
}

impl AttachmentIndex {
    #[cfg(test)]
    pub fn search(
        &mut self,
        conversation_id: Uuid,
        attachments: &[crate::attachments::Attachment],
        query: &str,
        budget: usize,
    ) -> Result<Vec<Passage>> {
        self.search_selected(conversation_id, attachments, query, budget, None)
    }

    fn search_selected(
        &mut self,
        conversation_id: Uuid,
        attachments: &[crate::attachments::Attachment],
        query: &str,
        budget: usize,
        selection: Option<&SearchSelection>,
    ) -> Result<Vec<Passage>> {
        if budget == 0 {
            return Ok(Vec::new());
        }
        let mut files: Vec<_> = attachments
            .iter()
            .filter(|file| file.image.is_none())
            .collect();
        files.sort_unstable_by_key(|file| file.id);
        let documents: Vec<_> = files
            .iter()
            .map(|file| SearchDocument {
                id: file.id,
                text: &file.text,
            })
            .collect();
        let names: HashMap<_, _> = files
            .iter()
            .map(|file| (file.id, file.name.as_str()))
            .collect();
        let index = self.cache.get(&documents, true)?;
        ranked_passages(
            index,
            SourceScope::Attachment(conversation_id),
            &names,
            &documents,
            selection,
            query,
            budget,
        )
    }
}

impl crate::Runtime {
    pub fn search_attachments(
        &self,
        id: Uuid,
        temporary: bool,
        query: &str,
        budget: usize,
    ) -> Result<Vec<Passage>> {
        self.search_selected_attachments(id, temporary, query, budget, None)
    }

    pub fn search_selected_attachments(
        &self,
        id: Uuid,
        temporary: bool,
        query: &str,
        budget: usize,
        selection: Option<&SearchSelection>,
    ) -> Result<Vec<Passage>> {
        if temporary {
            // Keep the session lock through indexing so erasure also drops this cache.
            let session = self.temporary.lock().map_err(|e| e.to_string())?;
            let session = session
                .as_ref()
                .filter(|session| session.id == id && !session.ending)
                .ok_or("The temporary chat is no longer available.")?;
            let attachments = session
                .originals
                .values()
                .map(|file| file.attachment.clone())
                .collect::<Vec<_>>();
            return self
                .attachment_index
                .lock()
                .map_err(|e| e.to_string())?
                .search_selected(id, &attachments, query, budget, selection);
        }
        let attachments = {
            let _guard = self.history.writer.lock().map_err(|e| e.to_string())?;
            self.history.recover()?;
            self.history.read_one(id)?.attachments
        };
        self.attachment_index
            .lock()
            .map_err(|e| e.to_string())?
            .search_selected(id, &attachments, query, budget, selection)
    }
}

#[derive(Default)]
pub(crate) struct ChatTextIndex {
    // The cache lives only in memory. Deleting a chat cannot leave a second file on disk.
    cache: MemoryPassageIndex,
}

impl ChatTextIndex {
    pub fn matches(&mut self, mut chats: Vec<Conversation>, query: &str) -> Result<Vec<Uuid>> {
        chats.sort_unstable_by_key(|chat| chat.id);
        let texts: Vec<_> = chats
            .iter()
            .filter(|chat| !chat.messages.is_empty() || !chat.attachments.is_empty())
            .map(|chat| {
                (
                    chat.id,
                    chat.messages
                        .iter()
                        .map(|message| message.content.as_str())
                        .chain(
                            chat.attachments
                                .iter()
                                .filter(|file| file.image.is_none())
                                .map(|file| file.text.as_str()),
                        )
                        .collect::<Vec<_>>()
                        .join("\n\n"),
                )
            })
            .collect();
        let documents: Vec<_> = texts
            .iter()
            .map(|(id, text)| SearchDocument { id: *id, text })
            .collect();
        let index = self.cache.get(&documents, false)?;
        let Some(query) = index.query(query, true)? else {
            return Ok(Vec::new());
        };
        let reader = index.index.reader().map_err(|e| e.to_string())?;
        let searcher = reader.searcher();
        let hits = searcher
            .search(&query, &DocSetCollector)
            .map_err(|e| e.to_string())?;
        let mut ids = HashSet::new();
        for address in hits {
            ids.insert(index.read(&searcher, address)?.id);
        }
        Ok(ids.into_iter().collect())
    }
}

pub fn validate(sources: &[Passage]) -> Result<()> {
    for (index, source) in sources.iter().enumerate() {
        if source.project_id.is_some() == source.conversation_id.is_some()
            || source.n != index + 1
            || source.section == 0
            || source.page == Some(0)
            || source.name.is_empty()
            || source.name.len() > 4096
            || source.text.chars().count() > 3200
        {
            return Err("Invalid saved file source.".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projects::ProjectFile;

    #[tokio::test]
    async fn repeated_bot_samples_are_bounded_and_isolated() {
        let id = Uuid::new_v4();
        let scope = crate::embedding::Scope::Bot(id);
        let index = ReferenceIndex::new(vec![("a.txt".into(), "mango".into())]).unwrap();
        for _ in 0..2 {
            let (hits, used) = index.search(id, "mango", None, scope).await.unwrap();
            assert!(!used);
            assert_eq!(hits[0].conversation_id, Some(id));
        }
        assert_eq!(index.recent.lock().unwrap().len(), 1);
        let other = Uuid::new_v4();
        let (hits, _) = index
            .search(other, "mango", None, crate::embedding::Scope::Bot(other))
            .await
            .unwrap();
        assert_eq!(hits[0].conversation_id, Some(other));
        let changed = ReferenceIndex::new(vec![("a.txt".into(), "peach".into())]).unwrap();
        assert_ne!(changed.fingerprint, index.fingerprint);
        assert!(changed
            .search(id, "mango", None, scope)
            .await
            .unwrap()
            .0
            .is_empty());
        for i in 0..35 {
            index
                .search(id, &format!("missing{i}"), None, scope)
                .await
                .unwrap();
        }
        assert_eq!(index.recent.lock().unwrap().len(), 32);
    }

    #[test]
    #[ignore = "Local PDF and optional search query"]
    fn local_pdf_lookup() {
        let path = std::env::var("STRAGGLER_TEST_PDF").unwrap();
        let now = std::time::Instant::now();
        let file = crate::attachments::extract(Path::new(&path))
            .unwrap()
            .attachment;
        let pages: Vec<_> = file.text.split('\x0c').collect();
        eprintln!(
            "{} pages, {} bytes, extraction {:?}",
            pages.len(),
            file.text.len(),
            now.elapsed()
        );
        let mut index = AttachmentIndex::default();
        for query in std::env::var("STRAGGLER_TEST_QUERY")
            .unwrap_or_default()
            .lines()
        {
            let now = std::time::Instant::now();
            let hits = index
                .search(Uuid::new_v4(), std::slice::from_ref(&file), query, 3000)
                .unwrap();
            eprintln!(
                "lookup {:?}, pages {:?}",
                now.elapsed(),
                hits.iter()
                    .map(|hit| pages
                        .iter()
                        .position(|page| page.contains(&hit.text))
                        .map(|i| i + 1))
                    .collect::<Vec<_>>()
            );
        }
    }

    #[test]
    fn page_breaks_preserve_empty_pages_and_distinct_definition_lookups() {
        let text="Una pagina di prova.\x0c\x0cLa storia del tasso.\x0ctasso\nMammifero della famiglia dei mustelidi.";
        let file = crate::attachments::Attachment {
            id: Uuid::new_v4(),
            name: "manual.pdf".into(),
            extension: "pdf".into(),
            size: 100,
            text: text.into(),
            image: None,
        };
        let hits = AttachmentIndex::default()
            .search(Uuid::new_v4(), &[file], "Cosa significa tasso?", 512)
            .unwrap();
        assert_eq!(hits[0].page, Some(4));
        assert!(hits[0].text.contains("Mammifero"));
        assert!(hits.iter().all(|hit| !hit.text.contains('\x0c')));
    }
    #[test]
    fn attachment_index_is_memory_only_refreshes_content_and_preserves_scope() {
        let id = Uuid::new_v4();
        let mut files = vec![crate::attachments::Attachment {
            id: Uuid::new_v4(),
            name: "research.txt".into(),
            extension: "txt".into(),
            size: 20000,
            text: format!(
                "{}neutrino evidence",
                "unrelated archival text. ".repeat(600)
            ),
            image: None,
        }];
        let mut index = AttachmentIndex::default();
        let sources = index.search(id, &files, "neutrino", 1000).unwrap();
        assert!(!sources.is_empty());
        assert!(sources[0].section > 1);
        assert_eq!(sources[0].conversation_id, Some(id));
        assert_eq!(sources[0].project_id, None);
        assert!(sources[0].text.contains("neutrino"));
        validate(&sources).unwrap();
        let key = index.cache.index.as_ref().unwrap().0;
        files[0].name = "renamed.txt".into();
        let other = Uuid::new_v4();
        let renamed = index.search(other, &files, "neutrino", 1000).unwrap();
        assert_eq!(renamed[0].name, "renamed.txt");
        assert_eq!(renamed[0].conversation_id, Some(other));
        assert_eq!(index.cache.index.as_ref().unwrap().0, key);
        files[0].text = "replacement evidence about telescopes".into();
        assert!(index
            .search(id, &files, "neutrino", 1000)
            .unwrap()
            .is_empty());
        assert_ne!(index.cache.index.as_ref().unwrap().0, key);
        assert!(!index
            .search(id, &files, "telescopes", 1000)
            .unwrap()
            .is_empty());
        assert!(index
            .search(id, &[], "telescopes", 1000)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn sidebar_index_includes_attachment_text_and_refreshes_after_removal() {
        let id = Uuid::new_v4();
        let mut chat: Conversation = serde_json::from_value(serde_json::json!({
            "id": id, "title": "Research", "createdAt": 1, "updatedAt": 1, "model": null,
            "messages": [], "attachments": [{"id": Uuid::new_v4(), "name": "notes.txt", "extension": "txt", "size": 10, "text": "neutrino observations"}]
        })).unwrap();
        chat.attachments[0].text = format!("{}neutrino observations", "x ".repeat(1598));
        let mut index = ChatTextIndex::default();
        assert_eq!(
            index.matches(vec![chat.clone()], "neutrino").unwrap(),
            vec![id]
        );
        chat.attachments.clear();
        assert!(index.matches(vec![chat], "neutrino").unwrap().is_empty());
    }

    #[test]
    fn rebuilds_from_included_files_and_keeps_ranked_passages_within_budget() {
        let temp = tempfile::tempdir().unwrap();
        let index = temp.path().join("index");
        let file = ProjectFile {
            id: Uuid::new_v4(),
            name: "notes.txt".into(),
            extension: "txt".into(),
            size: 1000,
            included: true,
            text: "The researcher was studying the migrations of birds near the river. ".repeat(64),
            tokens: None,
            token_source: None,
            run_id: None,
        };
        let mut project = Project {
            id: Uuid::new_v4(),
            name: "Research".into(),
            description: String::new(),
            instructions: String::new(),
            tags: Vec::new(),
            starred: false,
            archived: false,
            created_at: 1,
            updated_at: 1,
            files: vec![file],
        };
        assert_eq!(language(&project.files[0].text), "eng");
        let results = search(&index, &project, "migration", 80).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].file_id, project.files[0].id);
        assert!(results[0].text.contains("migrations"));
        assert!(results[0].text.chars().count() < 320);
        assert!(search(&index, &project, "birds", 80).unwrap().len() == 1);
        project.files[0].included = false;
        assert!(search(&index, &project, "birds", 80).unwrap().is_empty());
        let selection = SearchSelection {
            hybrid: Default::default(),
            file_ids: HashSet::from([project.files[0].id]),
            mode: SearchMode::Overview,
        };
        assert!(
            search_selected(&index, &project, "notes.txt", 100, Some(&selection))
                .unwrap()
                .is_empty()
        );
        project.files[0].included = true;
        project.files[0].text = "A replacement with elephants.".into();
        assert!(search(&index, &project, "birds", 80).unwrap().is_empty());
        let restored =
            search_selected(&index, &project, "notes.txt", 100, Some(&selection)).unwrap();
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].text, project.files[0].text);
        assert_eq!(search(&index, &project, "elephants", 80).unwrap().len(), 1);
    }

    #[test]
    fn sections_keep_unicode_boundaries_and_overlap() {
        let input = format!(
            "{}{}{}",
            "a".repeat(2800),
            "☕".repeat(400),
            "b".repeat(180)
        );
        let sections = sections(&input, false).collect::<Vec<_>>();
        assert_eq!(sections.len(), 2);
        assert_eq!(sections[0].chars().count(), 3200);
        assert_eq!(sections[1].chars().count(), 580);
        assert!(sections[0].ends_with(&"☕".repeat(400)));
        assert!(sections[1].starts_with(&"☕".repeat(400)));
    }
}

#[cfg(test)]
mod benchmark;
