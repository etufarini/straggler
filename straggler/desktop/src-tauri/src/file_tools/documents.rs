use super::{
    folder::{Folder, Version},
    profile::MAX_FILE_BYTES,
};
use crate::{attachments, Result};
use std::path::Path;
use tokio_util::sync::CancellationToken;

pub(super) struct SourceText {
    pub text: String,
    pub source_bytes: usize,
    pub editable_version: Option<(Version, (u64, u64))>,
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

pub(super) fn read(folder: &Folder, path: &str, cancel: &CancellationToken) -> Result<SourceText> {
    if cancel.is_cancelled() {
        return Err("The request was stopped.".into());
    }
    let extension = document_extension(path);
    let limit = if extension.is_some() {
        attachments::MAX_FILE_BYTES
    } else {
        MAX_FILE_BYTES as u64
    };
    let file = folder.read_bytes(path, limit)?;
    let source_bytes = file.bytes.len();
    let direct_text = std::str::from_utf8(&file.bytes)
        .ok()
        .filter(|text| !text.contains('\0'));
    let result = if let Some(text) = direct_text.filter(|_| extension.is_none()) {
        SourceText {
            text: text.to_owned(),
            source_bytes,
            editable_version: Some((file.version, file.parent_identity)),
        }
    } else {
        SourceText {
            text: attachments::extract_linked_text(
                extension.as_deref().unwrap_or(""),
                &file.bytes,
                cancel,
            )?,
            source_bytes,
            editable_version: None,
        }
    };
    if cancel.is_cancelled() {
        return Err("The request was stopped.".into());
    }
    Ok(result)
}
