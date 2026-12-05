use super::{
    folder::{FileBytes, Folder, Version},
    profile::MAX_FILE_BYTES,
};
use crate::{attachments, Result};
use std::{borrow::Cow, collections::VecDeque, path::Path};
use tokio_util::sync::CancellationToken;

const MAX_CACHED_DOCUMENTS: usize = 4;
const MAX_CACHED_TEXT_BYTES: usize = 16 * 1024 * 1024;

pub(super) struct SourceText<'a> {
    pub text: Cow<'a, str>,
    pub source_bytes: usize,
    pub editable_version: Option<(Version, (u64, u64))>,
}

#[derive(Default)]
pub(super) struct Cache {
    documents: VecDeque<CachedDocument>,
    #[cfg(test)]
    pub extractions: usize,
}

struct CachedDocument {
    path: String,
    version: Version,
    text: Box<str>,
}

pub(super) fn document_extension(path: &str) -> Option<String> {
    let extension = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    matches!(extension.as_str(), "pdf" | "docx" | "xlsx").then_some(extension)
}

pub(super) fn require_text_path(path: &str) -> Result<()> {
    if document_extension(path).is_some() {
        return Err(
            "PDF, Word and Excel documents are read-only. Choose a UTF-8 text file to change."
                .into(),
        );
    }
    Ok(())
}

impl Cache {
    pub fn read(
        &mut self,
        folder: &Folder,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<SourceText<'_>> {
        if cancel.is_cancelled() {
            return Err("The request was stopped.".into());
        }
        let extension = document_extension(path);
        let limit = if extension.is_some() {
            attachments::MAX_FILE_BYTES
        } else {
            MAX_FILE_BYTES as u64
        };
        // Refresh the version from the checked file bytes, even on a cache hit.
        let file = folder.read_bytes(path, limit)?;
        let source_bytes = file.bytes.len();
        let (text, editable_version) = if let Some(extension) = extension {
            (self.convert(path, &extension, file, cancel)?, None)
        } else if let Some(text) = std::str::from_utf8(&file.bytes)
            .ok()
            .filter(|text| !text.contains('\0'))
        {
            (
                Cow::Owned(text.to_owned()),
                Some((file.version, file.parent_identity)),
            )
        } else {
            (
                Cow::Owned(attachments::extract_linked_text("", &file.bytes, cancel)?),
                None,
            )
        };
        if cancel.is_cancelled() {
            return Err("The request was stopped.".into());
        }
        Ok(SourceText {
            text,
            source_bytes,
            editable_version,
        })
    }

    fn convert(
        &mut self,
        path: &str,
        extension: &str,
        file: FileBytes,
        cancel: &CancellationToken,
    ) -> Result<Cow<'_, str>> {
        let cached = self
            .documents
            .iter()
            .position(|entry| entry.path == path)
            .and_then(|index| self.documents.remove(index));
        let entry = if let Some(entry) = cached.filter(|entry| entry.version == file.version) {
            entry
        } else {
            #[cfg(test)]
            {
                self.extractions += 1;
            }
            let text = attachments::extract_linked_text(extension, &file.bytes, cancel)?;
            if text.len() > MAX_CACHED_TEXT_BYTES {
                return Ok(Cow::Owned(text));
            }
            CachedDocument {
                path: path.into(),
                version: file.version,
                text: text.into_boxed_str(),
            }
        };
        // Keep the most recently requested documents within both cache limits.
        let mut bytes = self
            .documents
            .iter()
            .map(|doc| doc.text.len())
            .sum::<usize>();
        while self.documents.len() >= MAX_CACHED_DOCUMENTS
            || bytes + entry.text.len() > MAX_CACHED_TEXT_BYTES
        {
            bytes -= self.documents.pop_front().unwrap().text.len();
        }
        self.documents.push_back(entry);
        Ok(Cow::Borrowed(&self.documents.back().unwrap().text))
    }
}
