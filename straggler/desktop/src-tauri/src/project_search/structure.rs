// Treat extracted text as data. These are boundary hints, never parsers or
// synthetic citation text. Unrecognized formats keep the generic splitter.
pub(super) fn block(line: &str) -> bool {
    let line = line.trim();
    [
        "# ",
        "## ",
        "### ",
        "#### ",
        "##### ",
        "###### ",
        "fn ",
        "pub fn ",
        "async fn ",
        "pub async fn ",
        "def ",
        "async def ",
        "class ",
        "function ",
        "export function ",
        "async function ",
        "- ",
    ]
    .iter()
    .any(|prefix| line.starts_with(prefix))
        || line.starts_with('{')
        || line.ends_with(':') && line.split_whitespace().count() == 1
        || line.starts_with('"') && (line.ends_with('{') || line.ends_with('['))
}

pub(super) fn boundary(window: &str) -> Option<usize> {
    let mut offset = 0;
    for line in window.split_inclusive(['\n', '\u{c}']) {
        if offset > 0 && block(line) && !window[..offset].trim().is_empty() {
            return Some(offset);
        }
        offset += line.len();
        if line.ends_with('\u{c}') || line.trim().is_empty() && !window[..offset].trim().is_empty()
        {
            return Some(offset);
        }
    }
    None
}

// Recognize a consistent header and two rows. Ignore ambiguous quoted
// multiline records and long headers. Use this only to contextualize vectors.
pub(super) fn header(text: &str) -> Option<&str> {
    let sample = text.get(..text.floor_char_boundary(text.len().min(2048)))?;
    let mut lines = sample.lines();
    let first = lines.next()?;
    let rows = [lines.next()?, lines.next()?];
    if first.len() > 96 || !first.contains(char::is_alphabetic) {
        return None;
    }
    [',', ';', '\t']
        .into_iter()
        .any(|delimiter| {
            let columns = first.matches(delimiter).count();
            columns > 0
                && rows.iter().all(|l| {
                    l.matches(delimiter).count() == columns && l.matches('"').count() % 2 == 0
                })
                && first.matches('"').count() % 2 == 0
        })
        .then_some(first)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn splits_before_logical_blocks_and_keeps_source_offsets() {
        for next in [
            "## Header",
            "    async def foo():",
            "  \"items\": [",
            "config:",
            "- name: entry",
        ] {
            let text = format!("π first\n{next}\nmore");
            assert_eq!(boundary(&text), Some("π first\n".len()));
        }
        assert_eq!(boundary("page\u{c}next"), Some(5));
        assert_eq!(boundary("body\r\n\r\nnext"), Some(8));
        assert_eq!(header("key,value\na,1\nb,2"), Some("key,value"));
        assert_eq!(header("first, line\nother\nend"), None);
    }
}
