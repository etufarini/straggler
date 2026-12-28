use crate::Result;
use calamine::{DataRef, Range, Reader as WorkbookReader, Xlsx, XlsxError};
use quick_xml::{events::Event, Reader};
use serde::{Deserialize, Serialize};
use std::{
    borrow::Cow,
    collections::HashMap,
    fs::File,
    io::{self, Cursor, Read, Seek, SeekFrom},
    path::Path,
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use zip::ZipArchive;

// Linked folder tools and bot work items retain their smaller read permission.
pub const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
const MIB: u64 = 1024 * 1024;
pub(crate) fn import_limit(ext: &str) -> u64 {
    let mib = match ext {
        "pdf" => 250,
        "docx" | "pptx" | "xlsx" | "odt" | "ods" | "epub" => 100,
        ext if crate::image_attachments::supported(ext) => 25,
        _ => 50,
    };
    mib * MIB
}

const MAX_ARCHIVE_EXPANSION: u64 = 64 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 2048;
const MAX_LINKED_SHEET_CELLS: u64 = 1_000_000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Attachment {
    pub id: Uuid,
    pub name: String,
    pub extension: String,
    pub size: u64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<crate::image_attachments::ImageMetadata>,
}

#[derive(Debug)]
pub struct ExtractedFile {
    pub attachment: Attachment,
    pub original: Vec<u8>,
}

pub fn supported(extension: &str) -> bool {
    document_supported(extension) || crate::image_attachments::supported(extension)
}

pub fn document_supported(extension: &str) -> bool {
    matches!(
        extension,
        "txt"
            | "odt"
            | "ods"
            | "rtf"
            | "epub"
            | "htm"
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
            | "md"
            | "docx"
            | "xlsx"
            | "pptx"
            | "pdf"
            | "csv"
            | "tsv"
            | "json"
            | "jsonl"
            | "yaml"
            | "yml"
            | "xml"
            | "html"
            | "log"
            | "toml"
            | "ini"
            | "sql"
            | "py"
            | "js"
            | "ts"
            | "rs"
            | "go"
            | "java"
            | "c"
            | "cpp"
            | "h"
            | "sh"
    )
}

pub fn extract(path: &Path) -> Result<ExtractedFile> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !supported(&extension) {
        let legacy = match extension.as_str() {
            "doc" => Some(("Word", "docx")),
            "xls" => Some(("Excel", "xlsx")),
            "ppt" => Some(("PowerPoint", "pptx")),
            _ => None,
        };
        return Err(if let Some((family, replacement)) = legacy {
            format!("{family} 97–2003 (.{extension}) is not supported. Save it as .{replacement} and add it again.")
        } else {
            "This file type is not supported. Choose a supported text, code, document or image file.".into()
        });
    }
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("The file name is not valid UTF-8.")?
        .to_owned();
    if !path.is_absolute() {
        return Err("Choose an absolute file path.".into());
    }
    let file = File::open(path).map_err(|e| format!("Cannot read {name}: {e}"))?;
    let metadata = file
        .metadata()
        .map_err(|e| format!("Cannot inspect {name}: {e}"))?;
    if !metadata.is_file() {
        return Err("Choose a regular file, not a directory.".into());
    }
    let limit = import_limit(&extension);
    let oversize = || format!("This file exceeds the {} MiB import limit.", limit / MIB);
    if metadata.len() > limit {
        return Err(oversize());
    }
    let mut original = Vec::with_capacity(metadata.len() as usize);
    let mut file = file.take(limit + 1);
    let mut buffer = vec![0; 256 * 1024];
    loop {
        progress::update(0, 0)?;
        let n = file
            .read(&mut buffer)
            .map_err(|e| format!("Cannot read {name}: {e}"))?;
        if n == 0 {
            break;
        }
        original.extend_from_slice(&buffer[..n]);
    }
    if original.len() as u64 > limit {
        return Err(oversize());
    }
    let (text, image) = if crate::image_attachments::supported(&extension) {
        (
            format!("[Image: {name}]"),
            Some(crate::image_attachments::prepare(&original)?.0),
        )
    } else {
        (import_text(&extension, &original)?, None)
    };
    progress::finish()?;
    Ok(ExtractedFile {
        attachment: Attachment {
            id: Uuid::new_v4(),
            name,
            extension,
            size: original.len() as u64,
            text,
            image,
        },
        original,
    })
}

pub(crate) fn extract_linked_text(
    extension: &str,
    original: &[u8],
    cancel: &CancellationToken,
) -> Result<String> {
    extract_text(extension, original, Some(cancel))
}

pub(crate) fn import_text(extension: &str, original: &[u8]) -> Result<String> {
    if original.len() as u64 > import_limit(extension) {
        return Err("Document exceeds the import limit.".into());
    }
    extract_text(extension, original, None)
}

fn extract_text(
    extension: &str,
    original: &[u8],
    cancel: Option<&CancellationToken>,
) -> Result<String> {
    check_linked_extraction(cancel, 0)?;
    let reader = DocumentReader {
        contents: Cursor::new(original),
        cancel,
    };
    let text = match extension {
        "docx" => {
            let mut archive = ZipArchive::new(reader)
                .map_err(|e| format!("Cannot open this Word document: {e}"))?;
            check_archive(&mut archive, cancel)?;
            document_text(
                &read_part(&mut archive, "word/document.xml", cancel)?,
                cancel,
            )?
        }
        "pptx" => presentation_text(reader)?,
        "xlsx" => {
            {
                let mut archive = ZipArchive::new(DocumentReader {
                    contents: Cursor::new(original),
                    cancel,
                })
                .map_err(|error| format!("Cannot open this Excel workbook: {error}"))?;
                check_archive(&mut archive, cancel)?;
            }
            spreadsheet_text(reader)?
        }
        "odt" | "ods" | "epub" => books::read(reader, extension == "epub")?,
        "rtf" => rtf::read(original, cancel)?,
        "pdf" => pdf_text(original, cancel)?,
        _ => decode_text(original)?,
    };
    check_linked_extraction(cancel, text.len())?;
    Ok(text)
}

struct DocumentReader<'a> {
    contents: Cursor<&'a [u8]>,
    cancel: Option<&'a CancellationToken>,
}

impl Read for DocumentReader<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        check_linked_extraction(self.cancel, 0).map_err(io::Error::other)?;
        self.contents.read(buffer)
    }
}

impl Seek for DocumentReader<'_> {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        check_linked_extraction(self.cancel, 0).map_err(io::Error::other)?;
        self.contents.seek(position)
    }
}

fn check_linked_extraction(cancel: Option<&CancellationToken>, text_bytes: usize) -> Result<()> {
    if text_bytes > 50 * 1024 * 1024 {
        return Err("The document’s extracted text exceeds 50 MiB.".into());
    }
    if let Some(cancel) = cancel {
        if cancel.is_cancelled() {
            return Err("The request was stopped.".into());
        }
        if text_bytes > MAX_FILE_BYTES as usize {
            return Err("The document’s extracted text exceeds 10 MiB.".into());
        }
    }
    Ok(())
}

fn check_archive(
    archive: &mut ZipArchive<DocumentReader<'_>>,
    cancel: Option<&CancellationToken>,
) -> Result<()> {
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err("This document contains too many archive entries.".into());
    }
    let mut remaining = if cancel.is_some() {
        MAX_ARCHIVE_EXPANSION
    } else {
        256 * MIB
    };
    for index in 0..archive.len() {
        let part = archive
            .by_index_raw(index)
            .map_err(|error| format!("Cannot inspect this document’s archive: {error}"))?;
        remaining = remaining
            .checked_sub(part.size())
            .ok_or(if cancel.is_some() {
                "This document exceeds the 64 MiB expanded archive limit."
            } else {
                "This document exceeds the 256 MiB expanded archive limit."
            })?;
    }
    Ok(())
}

fn decode_text(bytes: &[u8]) -> Result<String> {
    let text = if let Some((encoding, offset)) = encoding_rs::Encoding::for_bom(bytes) {
        encoding
            .decode_without_bom_handling_and_without_replacement(&bytes[offset..])
            .map(|value| value.into_owned())
    } else if let Ok(text) = std::str::from_utf8(bytes) {
        Some(text.to_owned())
    } else {
        let mut detector = chardetng::EncodingDetector::new();
        detector.feed(bytes, true);
        detector
            .guess(None, true)
            .decode_without_bom_handling_and_without_replacement(bytes)
            .map(|value| value.into_owned())
    }
    .ok_or("This text encoding could not be read. Save the file as UTF-8 and try again.")?;
    if text.chars().any(|character| {
        character.is_control() && !matches!(character, '\n' | '\r' | '\t' | '\u{000c}')
    }) {
        return Err("This file contains binary data and cannot be read as text.".into());
    }
    Ok(text)
}

mod books;
mod pdf;
pub mod progress;
mod rtf;

fn pdf_text(original: &[u8], cancel: Option<&CancellationToken>) -> Result<String> {
    std::panic::catch_unwind(|| pdf::read(original, cancel)).unwrap_or_else(|_| {
        Err("Cannot extract text from this PDF. Try exporting it with embedded fonts.".into())
    })
}

fn read_part<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    name: &str,
    cancel: Option<&CancellationToken>,
) -> Result<String> {
    let file = archive
        .by_name(name)
        .map_err(|e| format!("The document is missing {name}: {e}"))?;
    let mut xml = String::new();
    let limit = MAX_ARCHIVE_EXPANSION;
    file.take(limit + 1)
        .read_to_string(&mut xml)
        .map_err(|e| format!("Cannot read document XML: {e}"))?;
    if xml.len() as u64 > limit {
        return Err("This document exceeds the 64 MiB expanded archive limit.".into());
    }
    check_linked_extraction(cancel, 0)?;
    Ok(xml)
}

fn document_text(xml: &str, cancel: Option<&CancellationToken>) -> Result<String> {
    let mut reader = Reader::from_str(xml);
    let mut output = String::new();
    let mut in_text = false;
    loop {
        check_linked_extraction(cancel, output.len())?;
        match reader
            .read_event()
            .map_err(|e| format!("Cannot read document XML: {e}"))?
        {
            Event::Start(element) if element.local_name().as_ref() == b"t" => in_text = true,
            Event::End(element) => match element.local_name().as_ref() {
                b"t" => in_text = false,
                b"p" => output.push('\n'),
                b"tc" => output.push('\t'),
                _ => {}
            },
            Event::Empty(element) => match element.local_name().as_ref() {
                b"tab" => output.push('\t'),
                b"br" => output.push('\n'),
                _ => {}
            },
            Event::Text(text) if in_text => {
                output.push_str(&text.xml10_content().map_err(|e| e.to_string())?)
            }
            Event::CData(text) if in_text => {
                output.push_str(&text.decode().map_err(|e| e.to_string())?)
            }
            Event::GeneralRef(reference) if in_text => {
                let name = reference.decode().map_err(|e| e.to_string())?;
                let entity = format!("&{name};");
                output.push_str(
                    &quick_xml::escape::unescape(&entity)
                        .map_err(|e| format!("Invalid XML entity: {e}"))?,
                );
            }
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(output.trim_end().to_owned())
}

fn attributes(
    element: &quick_xml::events::BytesStart<'_>,
    decoder: quick_xml::encoding::Decoder,
) -> Result<HashMap<String, String>> {
    element
        .attributes()
        .map(|entry| {
            let attribute = entry.map_err(|e| e.to_string())?;
            let key =
                String::from_utf8(attribute.key.as_ref().to_vec()).map_err(|e| e.to_string())?;
            Ok((
                key,
                attribute
                    .decoded_and_normalized_value(quick_xml::XmlVersion::Explicit1_0, decoder)
                    .map_err(|e| e.to_string())?
                    .into_owned(),
            ))
        })
        .collect()
}

fn presentation_text(reader: DocumentReader<'_>) -> Result<String> {
    let cancel = reader.cancel;
    let mut archive = ZipArchive::new(reader)
        .map_err(|e| format!("Cannot open this PowerPoint document: {e}"))?;
    check_archive(&mut archive, cancel)?;
    let presentation = read_part(&mut archive, "ppt/presentation.xml", cancel)?;
    let relationships = read_part(&mut archive, "ppt/_rels/presentation.xml.rels", cancel)?;
    let mut targets = HashMap::new();
    let mut reader = Reader::from_str(&relationships);
    loop {
        match reader.read_event().map_err(|e| e.to_string())? {
            Event::Empty(element) | Event::Start(element)
                if element.local_name().as_ref() == b"Relationship" =>
            {
                let values = attributes(&element, reader.decoder())?;
                if values
                    .get("Type")
                    .is_some_and(|value| value.ends_with("/slide"))
                    && values
                        .get("TargetMode")
                        .is_none_or(|value| value != "External")
                {
                    if let (Some(id), Some(target)) = (values.get("Id"), values.get("Target")) {
                        let target = if target.starts_with('/') {
                            target.trim_start_matches('/').to_owned()
                        } else {
                            format!("ppt/{target}")
                        };
                        targets.insert(id.clone(), target);
                    }
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    let mut reader = Reader::from_str(&presentation);
    let mut slides = Vec::new();
    let mut total = 0;
    let mut seen = std::collections::HashSet::new();
    loop {
        match reader.read_event().map_err(|e| e.to_string())? {
            Event::Empty(element) | Event::Start(element)
                if element.local_name().as_ref() == b"sldId" =>
            {
                let values = attributes(&element, reader.decoder())?;
                let id = values
                    .iter()
                    .find(|(key, _)| key.ends_with(":id"))
                    .map(|(_, value)| value)
                    .ok_or("A slide is missing its relationship identifier.")?;
                let part = targets
                    .get(id)
                    .ok_or("A slide relationship is missing from the presentation.")?;
                if cancel.is_some() && !seen.insert(part) {
                    return Err("A slide is referenced more than once.".into());
                }
                let slide = document_text(&read_part(&mut archive, part, cancel)?, cancel)?;
                total += slide.len();
                check_linked_extraction(cancel, total)?;
                slides.push(slide);
            }
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(slides.join("\n\n"))
}

fn spreadsheet_text(reader: DocumentReader<'_>) -> Result<String> {
    let cancel = reader.cancel;
    let mut workbook =
        Xlsx::new(reader).map_err(|e| format!("Cannot open this Excel workbook: {e}"))?;
    let mut sheets = Vec::new();
    let mut bytes = 0;
    for name in workbook.sheet_names().to_owned() {
        check_linked_extraction(cancel, bytes)?;
        let range = bounded_sheet(&mut workbook, &name, cancel)?;
        let text = format_sheet(&name, range.rows(), bytes, cancel, |cell| match cell {
            DataRef::SharedString(value) => Cow::Borrowed(value),
            DataRef::String(value) => Cow::Borrowed(value.as_str()),
            value => Cow::Owned(calamine::Data::from(value.clone()).to_string()),
        })?;
        bytes += text.len();
        sheets.push(text);
    }
    Ok(sheets.join("\n\n"))
}

fn format_sheet<'a, T: 'a>(
    name: &str,
    rows: impl Iterator<Item = &'a [T]>,
    previous_bytes: usize,
    cancel: Option<&CancellationToken>,
    display: impl Fn(&'a T) -> Cow<'a, str>,
) -> Result<String> {
    let mut text = format!("Sheet: {name}\n");
    for row in rows {
        for (index, cell) in row.iter().enumerate() {
            let value = display(cell);
            check_linked_extraction(cancel, previous_bytes + text.len() + value.len() + 1)?;
            if index > 0 {
                text.push('\t');
            }
            text.push_str(&value);
        }
        text.push('\n');
    }
    text.truncate(text.trim_end().len());
    Ok(text)
}

fn bounded_sheet<'a>(
    workbook: &'a mut Xlsx<DocumentReader<'_>>,
    name: &str,
    cancel: Option<&CancellationToken>,
) -> Result<Range<DataRef<'a>>> {
    let mut reader = match workbook.worksheet_cells_reader(name) {
        Ok(reader) => reader,
        Err(XlsxError::NotAWorksheet(_)) => return Ok(Range::empty()),
        Err(error) => return Err(format!("Cannot read sheet {name}: {error}")),
    };
    let mut cells = Vec::new();
    let (mut first_row, mut last_row) = (u32::MAX, 0);
    let (mut first_column, mut last_column) = (u32::MAX, 0);
    while let Some(cell) = reader
        .next_cell()
        .map_err(|error| format!("Cannot read sheet {name}: {error}"))?
    {
        check_linked_extraction(cancel, 0)?;
        if matches!(cell.get_value(), DataRef::Empty) {
            continue;
        }
        let (row, column) = cell.get_position();
        first_row = first_row.min(row);
        last_row = last_row.max(row);
        first_column = first_column.min(column);
        last_column = last_column.max(column);
        let height = u64::from(last_row - first_row) + 1;
        let width = u64::from(last_column - first_column) + 1;
        // Calamine creates a dense range from sparse cells. Bound that allocation
        // using actual cell positions instead of the workbook's declared dimensions.
        if height.saturating_mul(width) > MAX_LINKED_SHEET_CELLS
            || cells.len() as u64 >= MAX_LINKED_SHEET_CELLS
        {
            return Err("The worksheet exceeds the linked-file limit of one million cells.".into());
        }
        cells.push(cell);
    }
    Ok(Range::from_sparse(cells))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::history::{Conversation, History};
    use pdf_extract::{
        content::{Content, Operation},
        dictionary, Document, Object, Stream,
    };
    use std::{fs, io::Write};
    use zip::{write::SimpleFileOptions, ZipWriter};

    fn package(path: &Path, parts: &[(&str, &str)]) {
        let mut writer = ZipWriter::new(File::create(path).unwrap());
        for (name, contents) in parts {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(contents.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }

    pub(crate) fn pdf_document(pages: &[&[u8]]) -> Document {
        let mut document = Document::with_version("1.4");
        let pages_id = document.new_object_id();
        let font = document.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica",
            "Encoding" => "WinAnsiEncoding",
        });
        let mut children = Vec::<Object>::new();
        for text in pages {
            let content = Content {
                operations: vec![
                    Operation::new("BT", vec![]),
                    Operation::new("Tf", vec!["F1".into(), 12.into()]),
                    Operation::new("Td", vec![40.into(), 750.into()]),
                    Operation::new("Tj", vec![Object::string_literal(*text)]),
                    Operation::new("ET", vec![]),
                ],
            };
            let content =
                document.add_object(Stream::new(dictionary! {}, content.encode().unwrap()));
            let page = document.add_object(dictionary! {
                "Type" => "Page", "Parent" => pages_id, "Contents" => content,
            });
            children.push(page.into());
        }
        document.objects.insert(
            pages_id,
            dictionary! {
                "Type" => "Pages", "Count" => children.len() as i64, "Kids" => children,
                "Resources" => dictionary! {"Font" => dictionary! {"F1" => font}},
                "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            }
            .into(),
        );
        let catalog = document.add_object(dictionary! {"Type" => "Catalog", "Pages" => pages_id});
        document.trailer.set("Root", catalog);
        document.compress();
        document
    }

    #[test]
    fn ebooks_follow_spine_and_never_resolve_external_parts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("book.epub");
        for href in ["a.xhtml", "../a.xhtml", "https://invalid.example/a.xhtml"] {
            let manifest = format!(
                r#"<package><item id="a" href="{href}"/><item id="b" href="b.xhtml"/><itemref idref="b"/><itemref idref="a"/></package>"#
            );
            package(
                &path,
                &[
                    (
                        "META-INF/container.xml",
                        r#"<rootfile full-path="Book/content.opf"/>"#,
                    ),
                    ("Book/content.opf", &manifest),
                    ("Book/a.xhtml", "<body><p>Second</p></body>"),
                    (
                        "Book/b.xhtml",
                        "<body><script>hidden</script><p>First</p></body>",
                    ),
                ],
            );
            if href == "a.xhtml" {
                assert_eq!(
                    extract(&path)
                        .unwrap()
                        .attachment
                        .text
                        .split_whitespace()
                        .collect::<Vec<_>>(),
                    ["First", "Second"]
                );
            } else {
                assert!(extract(&path).unwrap_err().contains("member path"));
            }
        }
        for ext in ["odt", "ods"] {
            let path = dir.path().join(format!("sample.{ext}"));
            package(
                &path,
                &[(
                    "content.xml",
                    "<office:body><text:p>Text &amp; number</text:p></office:body>",
                )],
            );
            assert_eq!(
                extract(&path).unwrap().attachment.text.trim(),
                "Text & number"
            );
        }
        assert_eq!(
            import_text("rtf", br"{\rtf1\ansi{\fonttbl hidden}Caff\'e8 \u9731?}").unwrap(),
            "Caffè ☃"
        );
        assert!(import_text("rtf", br"{\rtf1\bin3 abc}").is_err());
    }

    #[test]
    fn imports_allow_larger_text_without_changing_folder_tool_limits() {
        let text = vec![b'x'; MAX_FILE_BYTES as usize + 1];
        assert_eq!(import_text("txt", &text).unwrap().len(), text.len());
        assert!(extract_linked_text("txt", &text, &CancellationToken::new())
            .unwrap_err()
            .contains("10 MiB"));
        assert_eq!(import_limit("png"), 25 * MIB);
        assert_eq!(import_limit("xlsx"), 100 * MIB);
        assert!(check_linked_extraction(None, 50 * 1024 * 1024 + 1).is_err());
    }

    #[test]
    fn text_formats_decode_utf16_and_detect_legacy_encoding_but_reject_binary() {
        let directory = tempfile::tempdir().unwrap();
        for extension in ["csv", "json", "yaml", "rs", "py", "sql", "html"] {
            let path = directory.path().join(format!("document.{extension}"));
            fs::write(&path, [0xff, 0xfe, b'H', 0, b'i', 0]).unwrap();
            assert_eq!(extract(&path).unwrap().attachment.text, "Hi");
            fs::write(&path, b"Binary\0data").unwrap();
            assert!(extract(&path).unwrap_err().contains("binary"));
        }
        assert_eq!(
            decode_text(b"Un caff\xe8 italiano").unwrap(),
            "Un caffè italiano"
        );
    }

    #[test]
    fn linked_conversion_stops_consuming_input_and_writing_output_after_cancellation() {
        let cancel = CancellationToken::new();
        let mut reader = DocumentReader {
            contents: Cursor::new(b"synthetic document"),
            cancel: Some(&cancel),
        };
        use pdf_extract::{OutputDev, Transform};
        let mut output = pdf::Pages::new(Some(&cancel));
        let write = |output: &mut pdf::Pages<'_>, text: &str| {
            output.output_character(&Transform::identity(), 1., 0., 1., text)
        };
        reader.read_exact(&mut [0]).unwrap();
        write(&mut output, "first").unwrap();
        cancel.cancel();
        assert!(reader.read_exact(&mut [0]).is_err());
        assert!(reader.seek(SeekFrom::Start(0)).is_err());
        assert!(write(&mut output, "later").is_err());
        assert_eq!(output.text, "first");
    }

    #[test]
    fn unicode_cmaps_preserve_page_numbers_and_reject_incomplete_codes() {
        for encoding in ["UniJIS-UCS2-H", "UniKS-UTF16-V"] {
            let bytes: Vec<_> = "caffè 日本"
                .encode_utf16()
                .flat_map(u16::to_be_bytes)
                .collect();
            for valid in [true, false] {
                let mut doc = pdf_document(&[b"", if valid { &bytes } else { &bytes[..1] }]);
                let font = doc
                    .objects
                    .values_mut()
                    .filter_map(|obj| obj.as_dict_mut().ok())
                    .find(|dict| dict.has_type(b"Font"))
                    .unwrap();
                font.set("Subtype", "Type0");
                font.set("Encoding", encoding);
                let mut buffer = Vec::new();
                doc.save_to(&mut buffer).unwrap();
                let result = pdf_text(&buffer, None);
                if valid {
                    assert_eq!(
                        result.unwrap().split('\x0c').nth(1).unwrap().trim(),
                        "caffè 日本"
                    );
                } else {
                    assert!(result.unwrap_err().contains("Cannot extract text"));
                }
            }
        }
    }

    #[test]
    fn pdf_text_keeps_page_order_non_ascii_text_and_original_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("report.PDF");
        pdf_document(&[b"First page: caf\xe9", b"Second page: the final paragraph"])
            .save(&path)
            .unwrap();
        let extracted = extract(&path).unwrap();
        let text = &extracted.attachment.text;
        assert!(text.contains("First page: café"));
        assert!(text.find("First page").unwrap() < text.find("Second page").unwrap());
        assert_eq!(extracted.attachment.extension, "pdf");
        assert_eq!(extracted.attachment.name, "report.PDF");
        assert_eq!(extracted.attachment.size, extracted.original.len() as u64);
        crate::file_tools::tests::assert_linked_document(&path, text);
        assert_eq!(extracted.original, fs::read(path).unwrap());
    }

    #[test]
    fn pdf_failures_preserve_history_and_valid_files_round_trip() {
        let directory = tempfile::tempdir().unwrap();
        let storage = directory.path().join("history");
        let history = History::new(storage.clone()).unwrap();
        let chat = Conversation {
            local_files: false,
            local_file_providers: Vec::new(),
            id: Uuid::new_v4(),
            title: "PDF attachments".into(),
            tags: Vec::new(),
            starred: None,
            title_customized: None,
            branched_from: None,
            created_at: 1,
            updated_at: 1,
            model: None,
            messages: vec![],
            attachments: vec![],
            options: None,
            project_id: None,
            own_system_prompt: None,
            summary: None,
        };
        history.save(&chat).unwrap();
        let record = storage.join(format!("{}.json", chat.id));
        let saved = fs::read(&record).unwrap();
        let source = directory.path().join("invalid.pdf");
        fs::write(&source, b"%PDF-1.4\nbroken").unwrap();
        assert!(history
            .add_attachment(chat.id, &source)
            .unwrap_err()
            .contains("Cannot extract text"));
        File::create(&source)
            .unwrap()
            .set_len(import_limit("pdf") + 1)
            .unwrap();
        assert!(history
            .add_attachment(chat.id, &source)
            .unwrap_err()
            .contains("250 MiB"));
        pdf_document(&[b""]).save(&source).unwrap();
        assert!(history
            .add_attachment(chat.id, &source)
            .unwrap_err()
            .contains("no extractable text"));

        let mut protected = pdf_document(&[b"Password-protected text"]);
        let file_id = Object::string_literal(b"0123456789abcdef".as_slice());
        protected.trailer.set("ID", vec![file_id.clone(), file_id]);
        let encryption =
            pdf_extract::EncryptionState::try_from(pdf_extract::EncryptionVersion::V2 {
                document: &protected,
                owner_password: "owner",
                user_password: "reader",
                key_length: 128,
                permissions: pdf_extract::Permissions::COPYABLE,
            })
            .unwrap();
        protected.encrypt(&encryption).unwrap();
        protected.save(&source).unwrap();
        assert!(history
            .add_attachment(chat.id, &source)
            .unwrap_err()
            .contains("requires a password"));
        assert_eq!(fs::read(record).unwrap(), saved);
        assert_eq!(fs::read_dir(&storage).unwrap().count(), 1);
        assert!(history.list().unwrap()[0].attachments.is_empty());

        pdf_document(&[b"Stored PDF text"]).save(&source).unwrap();
        let original = fs::read(&source).unwrap();
        let attached = history.add_attachment(chat.id, &source).unwrap();
        let attachment = &attached.attachments[0];
        fs::remove_file(source).unwrap();
        assert!(history.list().unwrap()[0].attachments[0]
            .text
            .contains("Stored PDF text"));
        let destination = directory.path().join("download.pdf");
        history
            .download_attachment(chat.id, attachment.id, &destination)
            .unwrap();
        assert_eq!(fs::read(destination).unwrap(), original);
        history.remove_attachment(chat.id, attachment.id).unwrap();
        assert!(history.list().unwrap()[0].attachments.is_empty());
        assert_eq!(
            fs::read_dir(storage.join(chat.id.to_string()).join("attachments"))
                .unwrap()
                .count(),
            0
        );
        let replacement = directory.path().join("replacement.pdf");
        pdf_document(&[b"Delete with the conversation"])
            .save(&replacement)
            .unwrap();
        history.add_attachment(chat.id, &replacement).unwrap();
        history.delete(chat.id).unwrap();
        assert!(history.list().unwrap().is_empty());
        assert!(!storage.join(chat.id.to_string()).exists());
    }

    #[test]
    fn text_and_markdown_preserve_utf8_and_reject_invalid_text_size_and_legacy_types() {
        let directory = tempfile::tempdir().unwrap();
        for extension in ["txt", "md"] {
            let path = directory.path().join(format!("notes.{extension}"));
            fs::write(&path, "# Notes\ncaffè ☕").unwrap();
            let extracted = extract(&path).unwrap();
            assert_eq!(extracted.attachment.text, "# Notes\ncaffè ☕");
            assert_eq!(extracted.original, fs::read(path).unwrap());
        }
        let invalid = directory.path().join("invalid.txt");
        fs::write(&invalid, [0xff, 0xfe, 0xff]).unwrap();
        assert!(extract(&invalid).unwrap_err().contains("UTF-8"));
        File::create(&invalid)
            .unwrap()
            .set_len(import_limit("txt") + 1)
            .unwrap();
        assert!(extract(&invalid).unwrap_err().contains("50 MiB"));
        for extension in ["doc", "xls", "ppt"] {
            let error = extract(&directory.path().join(format!("legacy.{extension}"))).unwrap_err();
            assert!(error.contains("97–2003"));
            assert!(error.contains(&format!("Save it as .{extension}x")));
        }
        assert!(extract(&directory.path().join("unsupported.binary"))
            .unwrap_err()
            .contains("not supported"));
    }

    #[test]
    fn word_text_runs_keep_order_entities_and_paragraphs() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("example.docx");
        package(
            &path,
            &[(
                "word/document.xml",
                r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>A &amp; B</w:t></w:r><w:r><w:t> ☕</w:t></w:r></w:p><w:p><w:r><w:t>Next</w:t><w:tab/><w:t>column</w:t></w:r></w:p></w:body></w:document>"#,
            )],
        );
        assert_eq!(
            extract(&path).unwrap().attachment.text,
            "A & B ☕\nNext\tcolumn"
        );
        crate::file_tools::tests::assert_linked_document(&path, "A & B ☕\nNext\tcolumn");
        package(&path, &[("other.xml", "<root/>")]);
        assert!(extract(&path).unwrap_err().contains("word/document.xml"));
    }

    #[test]
    fn powerpoint_uses_declared_slide_order_instead_of_zip_or_filename_order() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("example.pptx");
        package(
            &path,
            &[
                (
                    "ppt/slides/slide1.xml",
                    "<p:sld><a:p><a:r><a:t>First file</a:t></a:r></a:p></p:sld>",
                ),
                (
                    "ppt/slides/slide2.xml",
                    "<p:sld><a:p><a:r><a:t>Second file</a:t></a:r></a:p></p:sld>",
                ),
                (
                    "ppt/presentation.xml",
                    r#"<p:presentation><p:sldIdLst><p:sldId id="2" r:id="rB"/><p:sldId id="1" r:id="rA"/></p:sldIdLst></p:presentation>"#,
                ),
                (
                    "ppt/_rels/presentation.xml.rels",
                    r#"<Relationships><Relationship Id="rA" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rB" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>"#,
                ),
            ],
        );
        assert_eq!(
            extract(&path).unwrap().attachment.text,
            "Second file\n\nFirst file"
        );
    }

    #[test]
    fn spreadsheets_use_sheet_order_headings_and_tab_separated_rows() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("example.xlsx");
        package(
            &path,
            &[
                (
                    "[Content_Types].xml",
                    r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>"#,
                ),
                (
                    "_rels/.rels",
                    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
                ),
                (
                    "xl/workbook.xml",
                    r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Budget" sheetId="1" r:id="r1"/><sheet name="Notes" sheetId="2" r:id="r2"/></sheets></workbook>"#,
                ),
                (
                    "xl/_rels/workbook.xml.rels",
                    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>"#,
                ),
                (
                    "xl/worksheets/sheet1.xml",
                    r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>"#,
                ),
                (
                    "xl/worksheets/sheet2.xml",
                    r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>A note</t></is></c></row></sheetData></worksheet>"#,
                ),
            ],
        );
        let expected = "Sheet: Budget\nItem\t42\n\nSheet: Notes\nA note";
        crate::file_tools::tests::assert_linked_document(&path, expected);
        assert_eq!(
            extract(&path).unwrap().attachment.text,
            "Sheet: Budget\nItem\t42\n\nSheet: Notes\nA note"
        );
    }
}
