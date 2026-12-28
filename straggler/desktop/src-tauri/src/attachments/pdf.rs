//! Keep page boundaries as form feeds. A page may contain several search sections.
use super::*;
use pdf_extract::{Document, MediaBox, Object, OutputDev, OutputError, Transform};

const UNREADABLE: &str =
    "Cannot extract text from this PDF. Try exporting an unlocked copy with embedded fonts.";

pub(super) fn read(bytes: &[u8], cancel: Option<&CancellationToken>) -> Result<String> {
    let mut doc = Document::load_mem(bytes).map_err(|_| UNREADABLE)?;
    if doc.is_encrypted() {
        doc.decrypt("")
            .map_err(|_| "This PDF requires a password. Save an unlocked copy and add it again.")?;
    }
    progress::update(0, doc.page_iter().count() as u32)?;
    let mut output = Pages::new(cancel);
    // The layout decoder panics on predefined Type 0 CMaps other than Identity.
    let unsupported = doc
        .objects
        .values()
        .filter_map(|obj| obj.as_dict().ok())
        .any(|font| {
            font.get(b"Subtype")
                .and_then(Object::as_name)
                .is_ok_and(|name| name == b"Type0")
                && font
                    .get_deref(b"Encoding", &doc)
                    .and_then(Object::as_name)
                    .is_ok_and(|name| !matches!(name, b"Identity-H" | b"Identity-V"))
        });
    let decoded = !unsupported
        && std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            pdf_extract::output_doc(&doc, &mut output)
        }))
        .is_ok_and(|result| result.is_ok());
    output.check()?;
    progress::update(0, 0)?;
    if !decoded || output.text.trim().is_empty() {
        output.text.clear();
        let mut cache = HashMap::new();
        for (page, id) in doc.get_pages() {
            output.page(page)?;
            operations(&doc, id, &mut output, &mut cache)?;
        }
    }
    if output.text.trim().is_empty() {
        return Err(
            "This PDF has no extractable text. Scanned PDFs need OCR before they can be attached."
                .into(),
        );
    }
    Ok(output.text)
}

pub(super) struct Pages<'a> {
    cancel: Option<&'a CancellationToken>,
    pub(super) text: String,
    last: Option<(f64, f64)>,
    word: bool,
}
impl<'a> Pages<'a> {
    pub(super) fn new(cancel: Option<&'a CancellationToken>) -> Self {
        Self {
            cancel,
            text: String::new(),
            last: None,
            word: false,
        }
    }
    fn check(&self) -> Result<()> {
        check_linked_extraction(self.cancel, self.text.len())
    }
    fn page(&mut self, n: u32) -> Result<()> {
        progress::update(n, 0)?;
        if n > 1 {
            // Keep a visible blank line and put the page break on its own
            // line for linked tools that address extracted text by line.
            self.text.push_str("\n\n\x0c\n");
        }
        self.last = None;
        self.check()
    }
}
impl OutputDev for Pages<'_> {
    fn begin_page(
        &mut self,
        n: u32,
        _: &MediaBox,
        _: Option<(f64, f64, f64, f64)>,
    ) -> std::result::Result<(), OutputError> {
        self.page(n).map_err(io::Error::other)?;
        Ok(())
    }
    fn end_page(&mut self) -> std::result::Result<(), OutputError> {
        Ok(())
    }
    fn begin_word(&mut self) -> std::result::Result<(), OutputError> {
        self.word = true;
        Ok(())
    }
    fn end_word(&mut self) -> std::result::Result<(), OutputError> {
        Ok(())
    }
    fn end_line(&mut self) -> std::result::Result<(), OutputError> {
        Ok(())
    }
    fn output_character(
        &mut self,
        t: &Transform,
        width: f64,
        _: f64,
        size: f64,
        s: &str,
    ) -> std::result::Result<(), OutputError> {
        self.check().map_err(io::Error::other)?;
        let scale = size.abs() * t.m11.hypot(t.m12);
        if let Some((x, y)) = self.last.filter(|_| self.word) {
            if (t.m32 - y).abs() > scale * 0.5 {
                self.text.push('\n');
            } else if t.m31 - x > scale * 0.1 {
                self.text.push(' ');
            }
        }
        self.word = false;
        self.last = Some((t.m31 + width * scale, t.m32));
        if s != "\x0c" {
            self.text.push_str(s);
        }
        self.check().map_err(io::Error::other)?;
        Ok(())
    }
}

// Decode text-showing operations in content order. Unicode CMaps carry big-endian
// character codes even when the font itself is absent from the document.
// The document is immutable for the entire lookup. Page-local names can
// change, but a shared font dictionary only needs its CMap parsed once.
type Codecs<'a> = HashMap<*const pdf_extract::Dictionary, Option<pdf_extract::Encoding<'a>>>;
fn operations<'a>(
    doc: &'a Document,
    id: pdf_extract::ObjectId,
    out: &mut Pages<'_>,
    cache: &mut Codecs<'a>,
) -> Result<()> {
    // A parent may supply a direct resource dictionary, which get_page_fonts
    // only checks on the page itself. Follow the nearest resource owner.
    let mut owner = id;
    for _ in 0..64 {
        let node = doc.get_dictionary(owner).map_err(|_| UNREADABLE)?;
        if node.has(b"Resources") {
            break;
        }
        let Ok(parent) = node.get(b"Parent").and_then(Object::as_reference) else {
            break;
        };
        owner = parent;
    }
    let fonts = doc.get_page_fonts(owner).map_err(|_| UNREADABLE)?;
    let mut codecs = HashMap::new();
    for (name, font) in fonts {
        let key = std::ptr::from_ref(font);
        codecs.insert(name, key);
        if cache.contains_key(&key) {
            continue;
        }
        let unicode = font
            .get_deref(b"Encoding", doc)
            .and_then(Object::as_name)
            .is_ok_and(|name| {
                name.starts_with(b"Uni")
                    && ["-UCS2-H", "-UCS2-V", "-UTF16-H", "-UTF16-V"]
                        .iter()
                        .any(|suffix| name.ends_with(suffix.as_bytes()))
            });
        let codec = if unicode {
            None
        } else {
            Some(font.get_font_encoding(doc).map_err(|_| UNREADABLE)?)
        };
        cache.insert(key, codec);
    }
    let data = doc.get_page_content(id).map_err(|_| UNREADABLE)?;
    let content = pdf_extract::content::Content::decode(&data).map_err(|_| UNREADABLE)?;
    let mut current = None;
    let mut stack = Vec::new();
    for op in content.operations {
        let args = &op.operands;
        match op.operator.as_str() {
            "q" => stack.push(current),
            "Q" => current = stack.pop().flatten(),
            "Tf" => {
                current = args
                    .first()
                    .and_then(|v| v.as_name().ok())
                    .and_then(|name| codecs.get(name))
                    .and_then(|key| cache.get(key))
            }
            "Tm" | "T*" | "Td" | "TD" | "ET" => {
                if !out.text.ends_with(['\n', '\x0c']) {
                    out.text.push('\n');
                }
            }
            "Tj" | "TJ" | "'" | "\"" => {
                if matches!(op.operator.as_str(), "'" | "\"") {
                    out.text.push('\n');
                }
                let values = match args.last() {
                    Some(Object::Array(items)) => items.as_slice(),
                    Some(item) => std::slice::from_ref(item),
                    None => return Err(UNREADABLE.into()),
                };
                for item in values {
                    if let Ok(bytes) = item.as_str() {
                        let text = match current.ok_or(UNREADABLE)? {
                            None => encoding_rs::UTF_16BE
                                .decode_without_bom_handling_and_without_replacement(bytes)
                                .ok_or(UNREADABLE)?,
                            Some(codec) => Cow::Owned(
                                Document::decode_text(codec, bytes).map_err(|_| UNREADABLE)?,
                            ),
                        };
                        out.text.extend(text.chars().filter(|c| *c != '\x0c'));
                    } else if item.as_float().is_ok_and(|delta| delta < -120.) {
                        out.text.push(' ');
                    }
                    out.check()?;
                }
            }
            _ => {}
        }
        out.check()?;
    }
    Ok(())
}
