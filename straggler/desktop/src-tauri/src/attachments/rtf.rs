//! Text-only RTF. Reject binary payloads and unsupported code pages instead
//! of trying to interpret embedded objects or producing a misleading index.
use super::*;

pub(super) fn read(bytes: &[u8], cancel: Option<&CancellationToken>) -> Result<String> {
    const INVALID: &str = "Unsupported or malformed RTF. Export as UTF-8 text or DOCX.";
    if !bytes.starts_with(b"{\\rtf1") {
        return Err(INVALID.into());
    }
    let mut stack = Vec::new();
    let (mut hidden, mut alternatives) = (false, 1usize);
    let mut fallback = 0;
    let mut out = String::new();
    let mut pending = None;
    let mut i = 0;
    while i < bytes.len() {
        check_linked_extraction(cancel, out.len())?;
        let byte = bytes[i];
        i += 1;
        let value = match byte {
            b'{' => {
                if stack.len() >= 256 {
                    return Err(INVALID.into());
                }
                stack.push((hidden, alternatives));
                continue;
            }
            b'}' => {
                (hidden, alternatives) = stack.pop().ok_or(INVALID)?;
                continue;
            }
            b'\r' | b'\n' => continue,
            b'\\' => {
                let command = *bytes.get(i).ok_or(INVALID)?;
                i += 1;
                match command {
                    b'*' => {
                        hidden = true;
                        continue;
                    }
                    b'\\' | b'{' | b'}' => command,
                    b'~' => b' ',
                    b'\'' => {
                        let hex = std::str::from_utf8(bytes.get(i..i + 2).ok_or(INVALID)?)
                            .map_err(|_| INVALID)?;
                        i += 2;
                        u8::from_str_radix(hex, 16).map_err(|_| INVALID)?
                    }
                    c if c.is_ascii_alphabetic() => {
                        let start = i - 1;
                        while bytes.get(i).is_some_and(u8::is_ascii_alphabetic) {
                            i += 1;
                        }
                        let word = &bytes[start..i];
                        let start = i;
                        if bytes.get(i) == Some(&b'-') {
                            i += 1;
                        }
                        while bytes.get(i).is_some_and(u8::is_ascii_digit) {
                            i += 1;
                        }
                        let number = std::str::from_utf8(&bytes[start..i])
                            .ok()
                            .and_then(|v| v.parse::<i32>().ok());
                        if bytes.get(i) == Some(&b' ') {
                            i += 1;
                        }
                        match word {
                            b"bin" | b"mac" | b"pc" | b"pca" => return Err(INVALID.into()),
                            b"ansicpg" if number != Some(1252) => return Err(INVALID.into()),
                            b"fonttbl" | b"colortbl" | b"stylesheet" | b"info" | b"pict"
                            | b"object" | b"fldinst" | b"filetbl" | b"generator" => hidden = true,
                            b"uc" => {
                                alternatives =
                                    number.filter(|v| (0..=16).contains(v)).ok_or(INVALID)? as usize
                            }
                            b"u" if !hidden => {
                                let unit = number
                                    .filter(|v| (-32768..=65535).contains(v))
                                    .ok_or(INVALID)?
                                    as u16;
                                if (0xd800..=0xdbff).contains(&unit) && pending.is_none() {
                                    pending = Some(unit);
                                } else {
                                    for ch in
                                        char::decode_utf16(pending.take().into_iter().chain([unit]))
                                    {
                                        out.push(ch.map_err(|_| INVALID)?);
                                    }
                                }
                                fallback = alternatives;
                            }
                            b"par" | b"line" | b"row" if !hidden => out.push('\n'),
                            b"tab" | b"cell" if !hidden => out.push('\t'),
                            _ => {}
                        }
                        continue;
                    }
                    _ => continue,
                }
            }
            c => c,
        };
        if fallback > 0 {
            fallback -= 1;
            continue;
        }
        if hidden {
            continue;
        }
        if stack.is_empty() || pending.is_some() || value == 0 {
            return Err(INVALID.into());
        }
        if value.is_ascii() {
            out.push(value as char);
        } else {
            out.push_str(&encoding_rs::WINDOWS_1252.decode(&[value]).0);
        }
    }
    if !stack.is_empty() || pending.is_some() || out.trim().is_empty() {
        return Err(INVALID.into());
    }
    Ok(out)
}
