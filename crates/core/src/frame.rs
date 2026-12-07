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
                let text = String::from_utf8_lossy(&std::mem::take(&mut self.buf)).into_owned();
                frames.push(strip_token_line(text));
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

/// Some pedals (seen on firmware 2.5.3 over USB and Bluetooth) begin every reply with a line
/// `token <16 hex digits> n` (or `y`) and put the answer on the lines after it. The line is the
/// device's session token, not data, and it breaks parsing, so it is dropped. A reply that is
/// only a token line (the answer to a `token` request) is kept as it is.
pub fn strip_token_line(frame: String) -> String {
    let Some((first, rest)) = frame.split_once(LINE_SEP) else {
        return frame;
    };
    let mut parts = first.split(' ');
    let is_token = parts.next() == Some("token")
        && parts
            .next()
            .is_some_and(|t| t.len() == 16 && t.bytes().all(|b| b.is_ascii_hexdigit()))
        && matches!(parts.next(), Some("n" | "y"))
        && parts.next().is_none();
    if is_token {
        rest.to_string()
    } else {
        frame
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

/// Split a reply to several `read` lines into its `path:json` records. The pedal puts a CRLF after a write's echo but
/// runs consecutive read answers together (`...:{"value":1}root\\app\\x:{"value":2}`, seen on firmware 2.5.3 over USB
/// 2026-12-07), so each line is also cut where a value ends and a path begins: `}root\` followed by anything but a
/// second backslash (inside a JSON string a backslash is always doubled, so that cannot be part of a value). Use it
/// only for read replies; `browse` lines carry descriptions and are split by [`split_lines`] alone.
pub fn split_records(frame: &str) -> Vec<&str> {
    const GLUE: &str = "}root\\";
    let mut out = Vec::new();
    for line in split_lines(frame) {
        let (mut start, mut from) = (0, 0);
        while let Some(off) = line[from..].find(GLUE) {
            let brace = from + off;
            let after = brace + GLUE.len();
            from = after;
            if line[after..].starts_with('\\') {
                continue;
            }
            out.push(&line[start..=brace]);
            start = brace + 1;
            from = start;
        }
        out.push(&line[start..]);
    }
    out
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
    #[test]
    fn read_answers_run_together_are_cut_at_each_path() {
        let glued =
            "root\\app\\a:{\"value\":1.0}root\\app\\b:{\"value\":\"x\"}root\\app\\c:{\"value\":3}";
        assert_eq!(
            split_records(glued),
            [
                "root\\app\\a:{\"value\":1.0}",
                "root\\app\\b:{\"value\":\"x\"}",
                "root\\app\\c:{\"value\":3}"
            ]
        );
        // CRLF-separated and mixed replies, and an empty frame
        assert_eq!(split_records("a:{}\r\nb:{}"), ["a:{}", "b:{}"]);
        assert_eq!(
            split_records("root\\a:{}root\\b:{}\r\nroot\\c:{}"),
            ["root\\a:{}", "root\\b:{}", "root\\c:{}"]
        );
        assert_eq!(split_records(""), Vec::<&str>::new());
        // a string value that happens to hold `}root\\` (escaped, as JSON must) is not cut
        let tricky = "root\\n:{\"value\":\"a}root\\\\b\"}";
        assert_eq!(split_records(tricky), [tricky]);
    }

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

    #[test]
    fn a_leading_token_line_is_dropped_but_a_token_reply_is_kept() {
        let mut r = FrameReader::new();
        let f = r
            .push(b"token A07FB66D9757744E n\r\nroot\\sys\\_name:{\"value\":\"x\"}\0token abc y\0token A07FB66D9757744E n\0")
            .unwrap();
        assert_eq!(f[0], "root\\sys\\_name:{\"value\":\"x\"}");
        assert_eq!(f[1], "token abc y");
        assert_eq!(f[2], "token A07FB66D9757744E n");
    }
}
