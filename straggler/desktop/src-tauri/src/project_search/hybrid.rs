use super::*;
use crate::embedding::{Chunk, Scope, Session};
use std::sync::Mutex;

use crate::embedding::Hit;
#[derive(Default)]
pub(super) enum Plan {
    #[default]
    Off,
    Collect(Mutex<Option<(Fingerprint, Vec<Chunk>)>>),
    Immutable(Vec<Hit>),
    Ready(Fingerprint, Vec<Hit>, std::sync::atomic::AtomicBool),
}
// Full-corpus embedding can exceed the vector budget on books. Keep
// Standard exhaustive and rerank a bounded lexical shortlist on demand.
pub(super) const FULL_INDEX_BYTES: usize = 2 * 1024 * 1024;

impl Plan {
    pub(super) fn prepare<'a>(
        &'a self,
        docs: &[&SearchDocument<'_>],
        candidates: &[retrieval::Candidate],
    ) -> Result<&'a [Hit]> {
        if let Self::Immutable(hits) = self {
            return Ok(hits);
        }
        if matches!(self, Self::Off) {
            return Ok(&[]);
        }
        let selected = docs
            .iter()
            .map(|d| SearchDocument {
                id: d.id,
                text: d.text,
            })
            .collect::<Vec<_>>();
        let hash = fingerprint(&selected)?;
        match self {
            Self::Collect(slot) => {
                let chunks = if docs.iter().map(|d| d.text.len()).sum::<usize>() > FULL_INDEX_BYTES
                {
                    candidates
                        .iter()
                        .take(16)
                        .map(retrieval::Candidate::embedding_window)
                        .collect()
                } else {
                    chunks(docs)
                };
                *slot.lock().map_err(|e| e.to_string())? = Some((hash, chunks));
            }
            Self::Ready(original, hits, used) if original == &hash => {
                used.store(true, std::sync::atomic::Ordering::Relaxed);
                return Ok(hits);
            }
            _ => {}
        }
        Ok(&[])
    }
}

// Never hold a storage lock during inference. Re-read permissions and text before fusion.
pub(super) async fn search(
    session: Option<&Session>,
    scope: Scope,
    query: &str,
    mut selection: Option<SearchSelection>,
    lookup: impl Fn(Option<&SearchSelection>) -> Result<Vec<Passage>>,
) -> Result<(Vec<Passage>, bool)> {
    let Some((session, selection)) = session.zip(selection.as_mut()) else {
        return Ok((lookup(selection.as_ref())?, false));
    };
    let epoch = session.epoch();
    selection.hybrid = Plan::Collect(Default::default());
    let standard = lookup(Some(selection))?;
    if let Plan::Collect(slot) = std::mem::take(&mut selection.hybrid) {
        if let Some((hash, chunks)) = slot.into_inner().map_err(|e| e.to_string())? {
            let hits = session.rank(scope, chunks, query, epoch).await;
            if !matches!(scope, Scope::Temporary(_)) {
                session.record_fallback(hits.is_none())
            }
            if let Some(hits) = hits {
                selection.hybrid = Plan::Ready(hash, hits, Default::default());
                let passages = lookup(Some(selection))?;
                let used = matches!(&selection.hybrid,Plan::Ready(_,_,flag) if flag.load(std::sync::atomic::Ordering::Relaxed));
                return Ok((passages, used));
            }
        }
    }
    if session.epoch() != epoch {
        return Ok((lookup(Some(selection))?, false));
    }
    Ok((standard, false))
}

impl crate::Runtime {
    pub fn warm_files(
        self: &std::sync::Arc<Self>,
        id: Uuid,
        project: bool,
        file_ids: HashSet<Uuid>,
    ) {
        let Some(session) = self.embedding.session(None) else {
            return;
        };
        if file_ids.is_empty() {
            return;
        }
        let scope = if project {
            Scope::Project(id)
        } else {
            Scope::Chat(id)
        };
        let ticket = session.queue(scope);
        let runtime = self.clone();
        tokio::spawn(async move {
            session
                .warm(scope, ticket, move || {
                    // Read only the saved, still included documents, after coalescing uploads.
                    let selection = SearchSelection {
                        file_ids,
                        mode: SearchMode::Lookup,
                        hybrid: Plan::Collect(Default::default()),
                    };
                    if project {
                        runtime.projects.search_selected(
                            &runtime.history,
                            id,
                            "",
                            1,
                            Some(&selection),
                        )?;
                    } else {
                        runtime.search_selected_attachments(id, false, "", 1, Some(&selection))?;
                    }
                    let Plan::Collect(slot) = selection.hybrid else {
                        unreachable!()
                    };
                    Ok(slot
                        .into_inner()
                        .map_err(|e| e.to_string())?
                        .map(|(_, chunks)| chunks)
                        .unwrap_or_default())
                })
                .await;
        });
    }

    pub fn forget_vectors(&self, id: Uuid, project: bool) -> Result<()> {
        self.embedding.forget(if project {
            Scope::Project(id)
        } else {
            Scope::Chat(id)
        })
    }
    pub async fn retrieve(
        &self,
        id: Uuid,
        temporary: Option<bool>,
        query: &str,
        budget: usize,
        selection: Option<SearchSelection>,
    ) -> Result<Vec<Passage>> {
        Ok(self
            .lookup_files(id, temporary, query, budget, selection)
            .await?
            .0)
    }
    pub async fn lookup_files(
        &self,
        id: Uuid,
        temporary: Option<bool>,
        query: &str,
        budget: usize,
        selection: Option<SearchSelection>,
    ) -> Result<(Vec<Passage>, bool)> {
        let scope = match temporary {
            None => Scope::Project(id),
            Some(true) => Scope::Temporary(id),
            Some(false) => Scope::Chat(id),
        };
        let session = self.embedding.session(None);
        search(
            session.as_ref(),
            scope,
            query,
            selection,
            |s| match temporary {
                None => self
                    .projects
                    .search_selected(&self.history, id, query, budget, s),
                Some(temp) => self.search_selected_attachments(id, temp, query, budget, s),
            },
        )
        .await
    }
}

pub(super) fn chunks(docs: &[&SearchDocument<'_>]) -> Vec<Chunk> {
    let mut chunks = Vec::new();
    for doc in docs {
        let header = structure::header(doc.text);
        for (i, section) in sections(doc.text, true).enumerate() {
            let mut start = 0;
            while start < section.len() {
                let limit = section[start..]
                    .char_indices()
                    .nth(400 - header.map_or(0, |h| h.len() + 1))
                    .map_or(section.len(), |(n, _)| start + n);
                let window = &section[start..limit];
                // Prefer whole paragraphs, then lines (records, code and table rows).
                let paragraph = structure::boundary(window);
                let line = window
                    .split_inclusive('\n')
                    .scan(0, |offset, line| {
                        *offset += line.len();
                        Some((*offset, line))
                    })
                    .find(|(_, line)| line.trim().len() >= 48 && line.ends_with('\n'))
                    .map(|(i, _)| i);
                let boundary = paragraph.into_iter().chain(line).min();
                let split = boundary.or_else(|| {
                    ["\n", ". ", "? ", "! ", " "].into_iter().find_map(|sep| {
                        let at = window.rfind(sep)? + sep.len();
                        (at >= window.len() / 3).then_some(at)
                    })
                });
                let end = if limit == section.len() && boundary.is_none() {
                    limit
                } else {
                    split.map_or(limit, |at| start + at)
                };
                if section[start..end].trim().is_empty() {
                    start = end;
                    continue;
                }
                chunks.push(Chunk {
                    id: doc.id,
                    section: i + 1,
                    text: section[start..end].to_owned(),
                    header: header
                        .filter(|h| !section[start..end].starts_with(h))
                        .map(str::to_owned),
                    start,
                });
                if chunks.len() > 32768 {
                    return vec![];
                }
                if end == section.len() {
                    break;
                }
                start = if boundary.is_some()
                    || split.is_some() && window[..end - start].ends_with('\n')
                {
                    end
                } else {
                    section[start..end]
                        .char_indices()
                        .rev()
                        .nth(48)
                        .map_or(end, |(n, _)| start + n)
                };
            }
        }
    }
    chunks
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn header_is_embedding_context_only_and_does_not_cross_documents() {
        let csv = format!("id,amount\n{}", "ß,1234567\n".repeat(90));
        let a = SearchDocument {
            id: Uuid::nil(),
            text: &csv,
        };
        let b = SearchDocument {
            id: Uuid::from_u128(2),
            text: "Unrelated document.",
        };
        let windows = chunks(&[&a, &b]);
        assert!(windows[0].header.is_none());
        assert_eq!(windows[1].header.as_deref(), Some("id,amount"));
        assert!(csv[windows[1].start..].starts_with(&windows[1].text));
        assert!(windows.last().unwrap().header.is_none());
    }
}
