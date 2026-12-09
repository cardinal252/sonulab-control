//! Turning a `.nam` model into what the pedal's model lists take, the way VoidX does it (captured 2026-12-06,
//! decoded 2026-12-09 from two uploads of real models; see protocol.md "Adding a model or IR").
//!
//! The model file is zero-padded to exactly 1 MiB (the slot size) and gzipped as one complete stream: the header
//! `1f8b 08 00 00000000 00 13`, a deflate stream, then the gzip trailer (CRC-32 of the padded 1 MiB, then its size
//! `00 00 10 00`, both little-endian). The stream is written as lowercase hex, followed by the two **characters**
//! `gz` (not hex digits: the pedal is sent them as text), then `0` characters up to a whole 2048-character chunk.
//! Chunk 0 is a 128-byte name header, as for an IR. VoidX's deflate encoder is not zlib's (its output is a few
//! hundred bytes smaller), so the bytes of the deflate stream differ from ours; both inflate to the same 1 MiB.
//! Nothing here sends anything. Uploading a model is still simulator only (`WriteKind::ModelUpload`).

use crate::error::{Error, Result};
use crate::irfile::{check_name, IR_CHUNK};
use flate2::{write::DeflateEncoder, Compression, Crc};
use std::io::Write;

pub const NAM_AMP_LIST: &str = "root\\nam_amp";
pub const NAM_DRIVE_LIST: &str = "root\\nam_drive";
/// Size every model is padded to before compressing (the list's slot size), and so the largest model.
pub const NAM_SLOT: usize = 1 << 20;
/// Bytes per `dwrite` chunk of a model (the list's `chunk`), so this many times two hex characters.
pub const NAM_CHUNK: usize = 1024;
/// The text that follows the gzip stream.
pub const NAM_MARK: &str = "gz";

fn bad(msg: impl Into<String>) -> Error {
    Error::Rejected(msg.into())
}

/// The gzip stream of `nam` padded to [`NAM_SLOT`]. Refuses a file that is not a JSON object (a `.nam` is one) or
/// does not fit the slot.
pub fn nam_gzip(nam: &[u8]) -> Result<Vec<u8>> {
    if nam.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
        return Err(bad("that is not a NAM model file"));
    }
    if nam.len() > NAM_SLOT {
        return Err(bad(format!(
            "that model is {} bytes; the pedal's slot takes at most {NAM_SLOT}",
            nam.len()
        )));
    }
    let mut padded = nam.to_vec();
    padded.resize(NAM_SLOT, 0);
    let mut out = vec![0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0x13];
    let mut enc = DeflateEncoder::new(out, Compression::best());
    enc.write_all(&padded).map_err(|e| bad(e.to_string()))?;
    out = enc.finish().map_err(|e| bad(e.to_string()))?;
    let mut crc = Crc::new();
    crc.update(&padded);
    out.extend(crc.sum().to_le_bytes());
    out.extend((NAM_SLOT as u32).to_le_bytes());
    Ok(out)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// The chunks as the values of the `dwrite`s: the 128-byte name header, then the stream text in 2048-character
/// pieces.
pub fn nam_chunks(name: &str, nam: &[u8]) -> Result<Vec<String>> {
    check_name(name)?;
    let mut text = hex(&nam_gzip(nam)?);
    text.push_str(NAM_MARK);
    while !text.len().is_multiple_of(2 * NAM_CHUNK) {
        text.push('0');
    }
    let mut header = name.as_bytes().to_vec();
    header.resize(IR_CHUNK, 0);
    let mut out = vec![hex(&header)];
    out.extend(
        text.as_bytes()
            .chunks(2 * NAM_CHUNK)
            .map(|c| String::from_utf8_lossy(c).into_owned()),
    );
    Ok(out)
}

/// The `dwrite` requests that put `nam` in slot `slot` of `list` (`root\nam_amp` or `root\nam_drive`) under `name`.
pub fn nam_lines(list: &str, slot: usize, name: &str, nam: &[u8]) -> Result<Vec<String>> {
    if list != NAM_AMP_LIST && list != NAM_DRIVE_LIST {
        return Err(bad("models go in the amp or the drive list"));
    }
    Ok(nam_chunks(name, nam)?
        .iter()
        .enumerate()
        .map(|(c, h)| format!("dwrite {list}:{{\"index\":{slot},\"chunk\":{c},\"value\":\"{h}\"}}"))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::read::GzDecoder;
    use std::io::Read;

    fn model(n: usize) -> Vec<u8> {
        let mut s = b"{\"version\":\"0.5.4\",\"weights\":[".to_vec();
        let mut x = 12345u32;
        while s.len() < n {
            x = x.wrapping_mul(1664525).wrapping_add(1013904223);
            s.extend(format!("{:.6},", (x >> 8) as f32 / 1e6).bytes());
        }
        s.truncate(n);
        s
    }

    #[test]
    fn the_stream_inflates_to_the_model_padded_to_one_mebibyte_with_the_gzip_trailer() {
        let nam = model(50_000);
        let gz = nam_gzip(&nam).unwrap();
        assert_eq!(&gz[..10], &[0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0x13]);
        assert_eq!(&gz[gz.len() - 4..], &[0, 0, 0x10, 0]); // 1 MiB, little-endian
        let mut out = Vec::new();
        GzDecoder::new(&gz[..]).read_to_end(&mut out).unwrap(); // checks the CRC too
        assert_eq!(out.len(), NAM_SLOT);
        assert_eq!(&out[..nam.len()], &nam[..]);
        assert!(out[nam.len()..].iter().all(|b| *b == 0));
    }

    #[test]
    fn chunks_are_a_name_header_then_the_hex_stream_the_mark_and_zeros_in_2048_character_pieces() {
        let nam = model(5_000);
        let c = nam_chunks("My Amp", &nam).unwrap();
        assert_eq!(c[0].len(), 2 * IR_CHUNK);
        assert!(c[0].starts_with("4d7920416d70") && c[0].ends_with("00"));
        assert!(c[1..].iter().all(|x| x.len() == 2 * NAM_CHUNK));
        let all: String = c[1..].concat();
        let g = all.find(NAM_MARK).unwrap();
        assert!(g.is_multiple_of(2) && all[g + 2..].bytes().all(|b| b == b'0'));
        assert!(all.len() - g - 2 < 2 * NAM_CHUNK);
        let mut gz = Vec::new();
        for i in (0..g).step_by(2) {
            gz.push(u8::from_str_radix(&all[i..i + 2], 16).unwrap());
        }
        assert_eq!(gz, nam_gzip(&nam).unwrap());
    }

    #[test]
    fn lines_name_the_list_slot_and_chunk_and_refuse_bad_input() {
        let nam = model(1_000);
        let l = nam_lines(NAM_DRIVE_LIST, 7, "Drive", &nam).unwrap();
        assert!(l[0].starts_with("dwrite root\\nam_drive:{\"index\":7,\"chunk\":0,\"value\":\""));
        assert!(l[1].contains("\"chunk\":1,"));
        assert!(nam_lines("root\\ir_list", 0, "X", &nam).is_err());
        assert!(nam_lines(NAM_AMP_LIST, 0, "", &nam).is_err());
        assert!(nam_gzip(b"<html>").is_err());
        assert!(nam_gzip(&model(NAM_SLOT + 1)).is_err());
    }

    /// Check against a real capture. `STOMP_NAM` is the `.nam` that was sent and `STOMP_NAM_SENT` a text file with the
    /// captured chunks 1.. of that upload, one `value` per line (see docs/capture.md). Our trailer and mark must equal
    /// the captured ones, and the captured stream must inflate to our padded model.
    /// `cargo test -p stomp-core nam_matches_the_voidx_capture -- --ignored`
    #[test]
    #[ignore = "needs STOMP_NAM and STOMP_NAM_SENT (your own capture)"]
    fn nam_matches_the_voidx_capture() {
        let nam = std::fs::read(std::env::var("STOMP_NAM").unwrap()).unwrap();
        let sent: String = std::fs::read_to_string(std::env::var("STOMP_NAM_SENT").unwrap())
            .unwrap()
            .lines()
            .collect();
        let g = sent.find(NAM_MARK).unwrap();
        let theirs: Vec<u8> = (0..g)
            .step_by(2)
            .map(|i| u8::from_str_radix(&sent[i..i + 2], 16).unwrap())
            .collect();
        let ours = nam_gzip(&nam).unwrap();
        assert_eq!(theirs[..10], ours[..10]);
        assert_eq!(theirs[theirs.len() - 8..], ours[ours.len() - 8..]);
        let mut out = Vec::new();
        GzDecoder::new(&theirs[..]).read_to_end(&mut out).unwrap();
        assert_eq!(&out[..nam.len()], &nam[..]);
        assert_eq!(out.len(), NAM_SLOT);
        assert!(sent[g + 2..].bytes().all(|b| b == b'0'));
    }
}
