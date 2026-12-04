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

/// Incremental reader: feed bytes as they arrive, get complete frames back.
#[derive(Default)]
pub struct FrameReader {
    buf: Vec<u8>,
}

impl FrameReader {
    pub fn new() -> Self {
        Self::default()
    }

    /// Push received bytes; returns every frame completed by them (NUL removed).
    pub fn push(&mut self, data: &[u8]) -> Vec<String> {
        let mut frames = Vec::new();
        for &b in data {
            if b == 0 {
                frames.push(String::from_utf8_lossy(&std::mem::take(&mut self.buf)).into_owned());
            } else {
                self.buf.push(b);
            }
        }
        frames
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
    match serde_json::from_str(json) {
        Ok(v) => Ok(v),
        Err(e) => {
            if json.contains("\"value\":,") || json.contains("\"value\":}") {
                let fixed = json
                    .replace("\"value\":,", "\"value\":null,")
                    .replace("\"value\":}", "\"value\":null}");
                serde_json::from_str(&fixed)
            } else {
                Err(e)
            }
        }
    }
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
        assert!(r.push(b"root:{\"v").is_empty());
        assert_eq!(r.pending(), 8);
        let f = r.push(b"alue\":1}\0second\0par");
        assert_eq!(
            f,
            vec!["root:{\"value\":1}".to_string(), "second".to_string()]
        );
        assert_eq!(r.pending(), 3);
    }

    #[test]
    fn lenient_json_accepts_empty_value() {
        let v = lenient_json("{\"desc\":\"Control\",\"value\":,\"type\":\"ctrl\"}").unwrap();
        assert!(v["value"].is_null());
        assert!(lenient_json("{\"value\":}").unwrap()["value"].is_null());
        assert!(lenient_json("{not json").is_err());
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
