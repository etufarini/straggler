// Retain the original field slices for citations. Decoding doubled quotes is
// only for the model's view, never for reconstructing the saved evidence.
use super::Result;

const MALFORMED: &str = "The table has inconsistent columns or invalid quoting.";
const TOO_LARGE: &str = "A table record is too large for cell verification.";

#[derive(Clone, Copy)]
pub(super) struct Batch<'a> {
    pub text: &'a str,
    pub first: usize,
    delimiter: u8,
}

// A closing quote must be followed by a delimiter, record end or EOF.
// All structural bytes are ASCII, so every slice ends on a UTF-8 boundary.
fn record<'a>(input: &mut &'a str, delimiter: u8) -> Result<Vec<&'a str>> {
    let bytes = input.as_bytes();
    let mut fields = Vec::new();
    let mut pos = 0;
    loop {
        let start = pos;
        if bytes.get(pos) == Some(&b'"') {
            pos += 1;
            loop {
                let Some(next) = bytes[pos..].iter().position(|&b| b == b'"') else {
                    return Err(MALFORMED.into());
                };
                pos += next + 1;
                if bytes.get(pos) != Some(&b'"') {
                    break;
                }
                pos += 1;
            }
        } else {
            while let Some(&b) = bytes.get(pos) {
                if b == delimiter || matches!(b, b'\r' | b'\n') {
                    break;
                }
                if b == b'"' {
                    return Err(MALFORMED.into());
                }
                pos += 1;
            }
        }
        if fields.len() >= 8192 {
            return Err(TOO_LARGE.into());
        }
        fields.push(&input[start..pos]);
        match bytes.get(pos) {
            Some(&b) if b == delimiter => pos += 1,
            Some(b'\r') => {
                pos += 1 + usize::from(bytes.get(pos + 1) == Some(&b'\n'));
                break;
            }
            Some(b'\n') => {
                pos += 1;
                break;
            }
            None => break,
            _ => return Err(MALFORMED.into()),
        }
    }
    *input = &input[pos..];
    Ok(fields)
}

pub(super) fn decoded(field: &str) -> std::borrow::Cow<'_, str> {
    match field.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        Some(inner) if inner.contains("\"\"") => inner.replace("\"\"", "\"").into(),
        Some(inner) => inner.into(),
        None => field.into(),
    }
}

pub(super) fn entries<'a>(
    row: usize,
    fields: &[&'a str],
) -> Vec<(usize, usize, std::borrow::Cow<'a, str>)> {
    fields
        .iter()
        .enumerate()
        .map(|(index, field)| (row, index + 1, decoded(field)))
        .collect()
}

fn split(text: &str, delimiter: u8, limit: usize) -> Result<Vec<Batch<'_>>> {
    let mut batches = Vec::new();
    let mut rest = text;
    let mut start = text;
    let mut first = 1;
    let mut number = 1;
    let mut width = None;
    let mut encoded_size = 2;
    while !rest.is_empty() {
        let before = rest;
        let cells = record(&mut rest, delimiter)?;
        if cells == [""] {
            if start.len() - rest.len() > limit {
                return Err(TOO_LARGE.into());
            }
            continue;
        }
        if cells.len() < 2 || *width.get_or_insert(cells.len()) != cells.len() {
            return Err(MALFORMED.into());
        }
        if before.len() - rest.len() > limit {
            return Err(TOO_LARGE.into());
        }
        // Reserve space for JSON on retry. A single record can fit as raw
        // text but exceed the JSON budget. Keep it intact for normal analysis
        // and let recovery enforce its own request limit.
        let encoded = serde_json::to_string(&entries(number, &cells))
            .map_err(|e| e.to_string())?
            .len()
            - 1;
        if start.len() - rest.len() > limit
            || (number != first && encoded_size + encoded > super::inference::PART)
        {
            if number == first {
                return Err(TOO_LARGE.into());
            }
            batches.push(Batch {
                text: &start[..start.len() - before.len()],
                first,
                delimiter,
            });
            first = number;
            start = before;
            encoded_size = 2;
        }
        encoded_size += encoded;
        number += 1;
    }
    if width.is_none() {
        return Err(MALFORMED.into());
    }
    batches.push(Batch {
        text: start,
        first,
        delimiter,
    });
    Ok(batches)
}

pub(super) fn batches<'a>(
    name: &str,
    text: &'a str,
    limit: usize,
) -> Option<Result<Vec<Batch<'a>>>> {
    let ext = std::path::Path::new(name).extension()?.to_str()?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if ext.eq_ignore_ascii_case("tsv") {
        return Some(split(text, b'\t', limit));
    }
    if !ext.eq_ignore_ascii_case("csv") {
        return None;
    }
    let mut selected = None;
    let mut error = MALFORMED.to_owned();
    for &delimiter in b",;\t|" {
        if !text.as_bytes().contains(&delimiter) {
            continue;
        }
        match split(text, delimiter, limit) {
            Ok(_) if selected.is_some() => {
                return Some(Err("The table delimiter is ambiguous.".into()))
            }
            Ok(parts) => selected = Some(parts),
            Err(reason) if reason == TOO_LARGE => error = reason,
            Err(_) => {}
        }
    }
    Some(selected.ok_or(error))
}

impl<'a> Batch<'a> {
    pub fn rows(self) -> Result<Vec<Vec<&'a str>>> {
        let mut rest = self.text;
        let mut rows = Vec::new();
        while !rest.is_empty() {
            let fields = record(&mut rest, self.delimiter)?;
            if fields != [""] {
                rows.push(fields);
            }
        }
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn logical_rows_keep_quoted_breaks_empty_cells_and_escapes() {
        let text = "\u{feff}id,note,state\r\n1,\"a, \"\"b\r\nc\"\"\",open\r\n\r\n2,,";
        let narrow = batches("x.CSV", text, 26).unwrap().unwrap();
        assert_eq!(narrow.len(), 3);
        assert_eq!(narrow[2].first, 3);
        let parts = batches("x.CSV", text, 27).unwrap().unwrap();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[1].first, 2);
        assert_eq!(
            parts[1].rows().unwrap(),
            [
                vec!["1", "\"a, \"\"b\r\nc\"\"\"", "open"],
                vec!["2", "", ""]
            ]
        );
        assert_eq!(parts.iter().map(|p| p.text).collect::<String>(), &text[3..]);
    }

    #[test]
    fn splits_before_records_when_utf8_escapes_or_crlf_straddle_the_limit() {
        for edge in ["é", "\"\"", "\r\n"] {
            let prefix = format!("1,{}\n2,\"", "x".repeat(32760));
            assert_eq!(prefix.len(), 32766);
            let text = format!("{prefix}a{edge}end\"");
            let parts = batches("x.csv", &text, 32768).unwrap().unwrap();
            assert_eq!(parts.len(), 2);
            assert_eq!(parts[1].text, format!("2,\"a{edge}end\""));
        }
    }

    #[test]
    fn delimiters_and_invalid_records_are_not_guessed() {
        for (name, sep) in [("x.tsv", "\t"), ("x.csv", ";"), ("x.csv", "|")] {
            let data = format!("a{sep}b\n1{sep}\"é,x\"");
            let parts = batches(name, &data, 64).unwrap().unwrap();
            assert_eq!(parts[0].rows().unwrap()[1][1], "\"é,x\"");
        }
        for bad in ["a,b\n1,\"oops", "a,b\n1,\"x\"y", "a,b\n1", "a,b;c\n1,2;3"] {
            assert!(batches("x.csv", bad, 64).unwrap().is_err());
        }
        assert!(batches("x.csv", "a,b\n1,\"too long\"", 5).unwrap().is_err());
        assert!(batches("x.md", "a,b", 10).is_none());
    }
}
