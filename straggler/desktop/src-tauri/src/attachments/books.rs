//! Read only declared XML members. No external resources, scripts or filesystem extraction.
use super::*;
use std::collections::HashSet;

pub(super) fn read(reader: DocumentReader<'_>, epub: bool) -> Result<String> {
    let cancel = reader.cancel;
    let mut archive = ZipArchive::new(reader).map_err(|_| "Cannot open this document archive.")?;
    check_archive(&mut archive, cancel)?;
    let parts = if epub {
        let container = read_part(&mut archive, "META-INF/container.xml", cancel)?;
        let mut package = None;
        elements(&container, |name, attrs| {
            if name == b"rootfile" && package.is_none() {
                package = attrs.get("full-path").cloned();
            }
            Ok(())
        })?;
        let package = package.ok_or("Missing EPUB package.")?;
        safe(&package)?;
        let base = package.rsplit_once('/').map_or("", |(dir, _)| dir);
        let mut manifest = HashMap::new();
        let mut spine = Vec::new();
        elements(
            &read_part(&mut archive, &package, cancel)?,
            |name, attrs| {
                if name == b"item" {
                    if let (Some(id), Some(path)) = (attrs.get("id"), attrs.get("href")) {
                        manifest.insert(id.clone(), path.clone());
                    }
                } else if name == b"itemref" {
                    spine.push(attrs.get("idref").ok_or("Missing EPUB chapter.")?.clone());
                }
                if manifest.len() > MAX_ARCHIVE_ENTRIES || spine.len() > MAX_ARCHIVE_ENTRIES {
                    return Err("Too many EPUB entries.".into());
                }
                Ok(())
            },
        )?;
        spine
            .iter()
            .map(|id| {
                let path = manifest.get(id).ok_or("Unknown EPUB chapter.")?;
                safe(path)?;
                Ok(if base.is_empty() {
                    path.clone()
                } else {
                    format!("{base}/{path}")
                })
            })
            .collect::<Result<Vec<_>>>()?
    } else {
        vec!["content.xml".to_owned()]
    };
    let mut seen = HashSet::new();
    let mut output = String::new();
    for part in parts {
        if !seen.insert(part.clone()) {
            return Err("Repeated document chapter.".into());
        }
        let xml = read_part(&mut archive, &part, cancel)?;
        let mut parser = Reader::from_str(&xml);
        let mut body = false;
        let mut hidden = 0usize;
        loop {
            check_linked_extraction(cancel, output.len())?;
            match parser
                .read_event()
                .map_err(|_| "Invalid document markup.")?
            {
                Event::Start(tag) => match tag.local_name().as_ref() {
                    b"body" => body = true,
                    b"script" | b"style" | b"annotation" => hidden += 1,
                    _ => {}
                },
                Event::End(tag) => match tag.local_name().as_ref() {
                    b"body" => body = false,
                    b"script" | b"style" | b"annotation" => hidden = hidden.saturating_sub(1),
                    b"table-cell" | b"td" => output.push('\t'),
                    b"p" | b"h" | b"h1" | b"h2" | b"h3" | b"li" | b"tr" | b"table-row" => {
                        output.push('\n')
                    }
                    _ => {}
                },
                Event::Empty(tag) if body && hidden == 0 => match tag.local_name().as_ref() {
                    b"br" | b"line-break" => output.push('\n'),
                    b"tab" | b"table-cell" => output.push('\t'),
                    b"s" => output.push(' '),
                    _ => {}
                },
                Event::Text(text) if body && hidden == 0 => {
                    output.push_str(&text.xml10_content().map_err(|_| "Invalid document text.")?)
                }
                Event::CData(text) if body && hidden == 0 => {
                    output.push_str(&text.decode().map_err(|_| "Invalid document text.")?)
                }
                Event::GeneralRef(reference) if body && hidden == 0 => {
                    let name = reference.decode().map_err(|_| "Invalid document entity.")?;
                    let entity = format!("&{name};");
                    output.push_str(
                        &quick_xml::escape::unescape(&entity)
                            .map_err(|_| "Unsupported document entity.")?,
                    );
                }
                Event::Eof => break,
                _ => {}
            }
        }
        output.push('\n');
    }
    if output.trim().is_empty() {
        return Err("No readable document text found.".into());
    }
    Ok(output)
}

fn safe(path: &str) -> Result<()> {
    if path.len() > 4096
        || path.contains([':', '\\', '\0'])
        || path.split('/').any(|p| matches!(p, "" | "." | ".."))
    {
        return Err("Invalid EPUB member path.".into());
    }
    Ok(())
}

fn elements(
    xml: &str,
    mut visit: impl FnMut(&[u8], HashMap<String, String>) -> Result<()>,
) -> Result<()> {
    let mut reader = Reader::from_str(xml);
    loop {
        match reader.read_event().map_err(|_| "Invalid EPUB package.")? {
            Event::Start(tag) | Event::Empty(tag) => visit(
                tag.local_name().as_ref(),
                attributes(&tag, reader.decoder())?,
            )?,
            Event::Eof => return Ok(()),
            _ => {}
        }
    }
}
