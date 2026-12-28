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
    Ready(Fingerprint, Vec<Hit>),
}
impl Plan {
    pub(super) fn prepare<'a>(&'a self, docs: &[&SearchDocument<'_>]) -> Result<&'a [Hit]> {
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
                let chunks = chunks(docs);
                *slot.lock().map_err(|e| e.to_string())? = Some((hash, chunks));
            }
            Self::Ready(original, hits) if original == &hash => return Ok(hits),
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
                selection.hybrid = Plan::Ready(hash, hits);
                return Ok((lookup(Some(selection))?, true));
            }
        }
    }
    if session.epoch() != epoch {
        return Ok((lookup(Some(selection))?, false));
    }
    Ok((standard, false))
}

impl crate::Runtime {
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
        let scope = match temporary {
            None => Scope::Project(id),
            Some(true) => Scope::Temporary(id),
            Some(false) => Scope::Chat(id),
        };
        let session = self.embedding.session(None);
        let (results, _) = search(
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
        .await?;
        Ok(results)
    }
}

pub(super) fn chunks(docs: &[&SearchDocument<'_>]) -> Vec<Chunk> {
    let mut chunks = Vec::new();
    for doc in docs {
        for (i, section) in sections(doc.text, true).enumerate() {
            let mut start = 0;
            while start < section.len() {
                let limit = section[start..]
                    .char_indices()
                    .nth(400)
                    .map_or(section.len(), |(n, _)| start + n);
                let window = &section[start..limit];
                // Prefer whole paragraphs, then lines (records, code and table rows).
                let split = ["\n\n", "\n", " "].into_iter().find_map(|sep| {
                    let at = window.rfind(sep)? + sep.len();
                    (at >= window.len() / 3).then_some(start + at)
                });
                let end = if limit == section.len() {
                    limit
                } else {
                    split.unwrap_or(limit)
                };
                chunks.push(Chunk {
                    id: doc.id,
                    section: i + 1,
                    text: section[start..end].to_owned(),
                    start,
                });
                if chunks.len() > 32768 {
                    return vec![];
                }
                if end == section.len() {
                    break;
                }
                start = if split.is_some() && window[..end - start].ends_with('\n') {
                    end
                } else {
                    section[start..end]
                        .char_indices()
                        .rev()
                        .nth(47)
                        .map_or(end, |(n, _)| start + n)
                };
            }
        }
    }
    chunks
}
