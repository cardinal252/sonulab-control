//! Frame encoding/decoding: lines joined by CRLF, frame terminated by NUL.

pub const LINE_SEP: &str = "\r\n";

/// Encode request lines into one frame (without trailing newline, ending in NUL).
pub fn encode<S: AsRef<str>>(lines: &[S]) -> Vec<u8> {
    let mut out = Vec::new();
    for (i, l) in lines.iter().enumerate() {
        if i > 0 {
            out.extend_from_slice(LINE_SEP.as_bytes());
        }
        out.extend_from_slice(l.as_ref().as_bytes());
    }
    out.push(0);
    out
}

/// A frame (the whole tree is ~96 KB) never legitimately reaches this size; a stream that does is
/// garbage or hostile, so the reader gives up instead of growing without bound.
pub const MAX_FRAME: usize = 4 * 1024 * 1024;

/// Incremental reader: feed bytes as they arrive, get complete frames back.
#[derive(Default)]
pub struct FrameReader {
    buf: Vec<u8>,
}

impl FrameReader {
    pub fn new() -> Self {
        Self::default()
    }

    /// Push received bytes; returns every frame completed by them (NUL removed). Fails (and
    /// discards the partial frame) if a frame grows past [`MAX_FRAME`].
    pub fn push(&mut self, data: &[u8]) -> crate::error::Result<Vec<String>> {
        let mut frames = Vec::new();
        for &b in data {
            if b == 0 {
                frames.push(String::from_utf8_lossy(&std::mem::take(&mut self.buf)).into_owned());
            } else {
                if self.buf.len() >= MAX_FRAME {
                    self.buf = Vec::new();
                    return Err(crate::error::Error::Protocol(format!(
                        "frame larger than {MAX_FRAME} bytes"
                    )));
                }
                self.buf.push(b);
            }
        }
        Ok(frames)
    }

    /// Bytes received for a frame that has not been terminated yet.
    pub fn pending(&self) -> usize {
        self.buf.len()
    }
}

/// Split a frame into its lines. An empty frame has no lines.
pub fn split_lines(frame: &str) -> Vec<&str> {
    if frame.is_empty() {
        Vec::new()
    } else {
        frame.split(LINE_SEP).collect()
    }
}

/// Split `path:json` at the first colon. Node names never contain colons.
pub fn split_path_json(line: &str) -> (&str, Option<&str>) {
    match line.find(':') {
        Some(i) => (&line[..i], Some(&line[i + 1..])),
        None => (line, None),
    }
}

/// Parse the device's JSON. The firmware sometimes emits an empty value
/// (`"value":,` or `"value":}`) for unset nodes; treat that as `null`.
pub fn lenient_json(json: &str) -> serde_json::Result<serde_json::Value> {
    serde_json::from_str(json).or_else(|e| match fill_empty_values(json) {
        Some(fixed) => serde_json::from_str(&fixed),
        None => Err(e),
    })
}

/// Insert `null` after any `:` that is directly followed by `,` or `}` outside a string.
/// Returns `None` if nothing needed fixing.
fn fill_empty_values(json: &str) -> Option<String> {
    let mut out = String::with_capacity(json.len() + 8);
    let (mut in_str, mut esc, mut after_colon, mut changed) = (false, false, false, false);
    for c in json.chars() {
        if in_str {
            match (esc, c) {
                (true, _) => esc = false,
                (false, '\\') => esc = true,
                (false, '"') => in_str = false,
                _ => {}
            }
        } else if c == '"' {
            in_str = true;
            after_colon = false;
        } else if c == ',' || c == '}' {
            if after_colon {
                out.push_str("null");
                changed = true;
            }
            after_colon = false;
        } else if !c.is_whitespace() {
            after_colon = c == ':';
        }
        out.push(c);
    }
    changed.then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_single_and_multi() {
        assert_eq!(
            encode(&["read root\\sys\\_name"]),
            b"read root\\sys\\_name\0"
        );
        assert_eq!(encode(&["a", "b"]), b"a\r\nb\0");
    }

    #[test]
    fn reader_handles_split_and_multiple_frames() {
        let mut r = FrameReader::new();
        assert!(r.push(b"root:{\"v").unwrap().is_empty());
        assert_eq!(r.pending(), 8);
        let f = r.push(b"alue\":1}\0second\0par").unwrap();
        assert_eq!(
            f,
            vec!["root:{\"value\":1}".to_string(), "second".to_string()]
        );
        assert_eq!(r.pending(), 3);
    }

    #[test]
    fn reader_refuses_an_endless_frame() {
        let mut r = FrameReader::new();
        let chunk = vec![b'x'; 1024 * 1024];
        for _ in 0..4 {
            assert!(r.push(&chunk).unwrap().is_empty());
        }
        assert!(r.push(b"x").is_err());
        assert_eq!(r.pending(), 0);
        assert_eq!(r.push(b"ok\0").unwrap(), vec!["ok".to_string()]);
    }

    #[test]
    fn lenient_json_accepts_empty_value() {
        let v = lenient_json("{\"desc\":\"Control\",\"value\":,\"type\":\"ctrl\"}").unwrap();
        assert!(v["value"].is_null());
        assert!(lenient_json("{\"value\":}").unwrap()["value"].is_null());
        assert!(lenient_json("{not json").is_err());
        // text inside strings is left alone
        let v = lenient_json("{\"d\":\"a\\\"value\\\":,b\",\"value\":}").unwrap();
        assert_eq!(v["d"], "a\"value\":,b");
        assert!(v["value"].is_null());
    }

    #[test]
    fn lines_and_path_split() {
        assert_eq!(split_lines(""), Vec::<&str>::new());
        assert_eq!(split_lines("a\r\nb"), vec!["a", "b"]);
        assert_eq!(
            split_path_json("root\\sys\\_logo:{\"value\":\"https://x\"}"),
            ("root\\sys\\_logo", Some("{\"value\":\"https://x\"}"))
        );
        assert_eq!(split_path_json("root\\app"), ("root\\app", None));
    }
}
