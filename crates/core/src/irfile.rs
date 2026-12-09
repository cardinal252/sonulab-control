//! Turning a WAV file into what the pedal's IR list takes, the way VoidX does it (captured 2026-12-06 against
//! `stompsim`, checked against the source files; see protocol.md "Adding a model or IR").
//!
//! One IR is a 128-byte header (the name, NUL padded) and then the first 2048 samples of the file scaled to
//! unit energy, as mono float32 little-endian, in 64 chunks of 128 bytes. Only the case that was captured and
//! checked is accepted (48 kHz, mono, at least 2048 samples): how VoidX treats other rates, stereo or short
//! files was not seen, and a guess would put a different sound on the pedal, so those are refused.
//! Nothing here sends anything; `Client::upload_ir` does, and only the simulator is allowed to (policy.rs).

use crate::error::{Error, Result};

pub const IR_LIST: &str = "root\\ir_list";
/// Samples kept from the start of the file.
pub const IR_SAMPLES: usize = 2048;
/// Sample rate of the pedal's IR slots (`wav_48000`).
pub const IR_RATE: u32 = 48_000;
/// Bytes per `dwrite` chunk of an IR (the list's `chunk`).
pub const IR_CHUNK: usize = 128;
/// Longest name. VoidX's names were 23 to 28 characters; 32 is an assumption taken from the preset list.
pub const NAME_MAX: usize = 32;

fn bad(msg: impl Into<String>) -> Error {
    Error::Rejected(msg.into())
}

/// A decoded WAV: the sample rate, channel count and interleaved samples in -1.0..1.0.
#[derive(Debug, PartialEq)]
pub struct Wav {
    pub rate: u32,
    pub channels: u16,
    pub samples: Vec<f32>,
}

fn le16(b: &[u8]) -> u16 {
    u16::from_le_bytes([b[0], b[1]])
}
fn le32(b: &[u8]) -> u32 {
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}

type Fmt = (u16, u16, u32, u16);

/// Read a RIFF/WAVE file: PCM 16, 24 or 32-bit, or 32-bit float (also inside a WAVE_FORMAT_EXTENSIBLE header).
pub fn parse_wav(bytes: &[u8]) -> Result<Wav> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(bad("that is not a WAV file"));
    }
    let (mut fmt, mut data): (Option<Fmt>, Option<&[u8]>) = (None, None);
    let mut pos = 12;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = le32(&bytes[pos + 4..]) as usize;
        let start = pos + 8;
        let end = start.saturating_add(size).min(bytes.len());
        let body = &bytes[start..end];
        if id == b"fmt " && body.len() >= 16 {
            let mut tag = le16(body);
            if tag == 0xFFFE && body.len() >= 26 {
                tag = le16(&body[24..]); // the sub-format's first two bytes
            }
            fmt = Some((tag, le16(&body[2..]), le32(&body[4..]), le16(&body[14..])));
        } else if id == b"data" {
            data = Some(body);
        }
        pos = start.saturating_add(size).saturating_add(size & 1);
    }
    let ((tag, channels, rate, bits), data) = fmt
        .zip(data)
        .ok_or_else(|| bad("that WAV file has no audio data"))?;
    if channels == 0 {
        return Err(bad("that WAV file has no channels"));
    }
    let samples: Vec<f32> = match (tag, bits) {
        (1, 16) => data.as_chunks::<2>().0.iter().map(|b| f32::from(i16::from_le_bytes(*b)) / 32768.0).collect(),
        (1, 24) => data
            .as_chunks::<3>().0.iter()
            .map(|b| (i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8) as f32 / 8_388_608.0)
            .collect(),
        (1, 32) => data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| (f64::from(i32::from_le_bytes(*b)) / 2_147_483_648.0) as f32)
            .collect(),
        (3, 32) => data.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect(),
        _ => return Err(bad(format!("unsupported WAV format (type {tag}, {bits} bits); use 16 or 24-bit PCM or 32-bit float"))),
    };
    Ok(Wav {
        rate,
        channels,
        samples,
    })
}

/// The 2048 samples VoidX sends: the first 2048 of the file, scaled so their squares sum to 1.0. Refuses what was
/// not captured (see the module note).
pub fn ir_samples(wav: &Wav) -> Result<Vec<f32>> {
    if wav.rate != IR_RATE {
        return Err(bad(format!(
            "this IR is {} Hz; only 48 kHz files are supported so far (how VoidX converts other rates has not been captured). Use the 48 kHz version",
            wav.rate
        )));
    }
    if wav.channels != 1 {
        return Err(bad(format!(
            "this IR has {} channels; only mono files are supported so far (how VoidX mixes stereo has not been captured)",
            wav.channels
        )));
    }
    if wav.samples.len() < IR_SAMPLES {
        return Err(bad(format!(
            "this IR has only {} samples; at least {IR_SAMPLES} are needed (how VoidX pads short files has not been captured)",
            wav.samples.len()
        )));
    }
    let head = &wav.samples[..IR_SAMPLES];
    let energy: f64 = head.iter().map(|x| f64::from(*x) * f64::from(*x)).sum();
    if !energy.is_finite() || energy <= 0.0 {
        return Err(bad("this IR is silent in its first 2048 samples"));
    }
    let k = 1.0 / energy.sqrt();
    Ok(head.iter().map(|x| (f64::from(*x) * k) as f32).collect())
}

/// A name the pedal's list can show: 1 to 32 printable ASCII characters.
pub fn check_name(name: &str) -> Result<()> {
    check_name_max(name, NAME_MAX)
}

/// [`check_name`] with another longest length (`stompctl rename-model-long`, to find where the pedal stops; the name
/// record is 128 bytes, so no more than 127 can ever be sent).
pub fn check_name_max(name: &str, max: usize) -> Result<()> {
    if name.is_empty()
        || name.len() > max.min(IR_CHUNK - 1)
        || !name.bytes().all(|b| (0x20..0x7f).contains(&b))
    {
        return Err(bad(format!(
            "a model name must be 1 to {max} plain characters (letters, digits, punctuation)"
        )));
    }
    if name.trim() != name {
        return Err(bad("a model name cannot start or end with a space"));
    }
    Ok(())
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// The 65 chunks as lowercase hex: the 128-byte name header, then the 64 chunks of samples.
pub fn ir_chunks(name: &str, samples: &[f32]) -> Result<Vec<String>> {
    ir_chunks_sized(name, samples, IR_CHUNK)
}

/// [`ir_chunks`] with the sample data cut into pieces of `chunk` bytes: the list's own `chunk` field. It was 128 on the
/// firmware VoidX was captured against (2026-12-06) and is 1024 on a pedal read 2026-12-09 (as for models, the name
/// header stays 128 bytes), and a pedal refuses a piece of the wrong size.
pub fn ir_chunks_sized(name: &str, samples: &[f32], chunk: usize) -> Result<Vec<String>> {
    check_name(name)?;
    if chunk == 0 || !(IR_SAMPLES * 4).is_multiple_of(chunk) {
        return Err(bad(
            "the pedal reports an IR chunk size this app does not understand",
        ));
    }
    if samples.len() != IR_SAMPLES {
        return Err(bad("an IR is exactly 2048 samples"));
    }
    let mut header = name.as_bytes().to_vec();
    header.resize(IR_CHUNK, 0);
    let data: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
    let mut out = vec![hex(&header)];
    out.extend(data.chunks(chunk).map(hex));
    Ok(out)
}

/// The `dwrite` requests that put `wav` in IR slot `slot` under `name`, in the order and shape VoidX sent them.
pub fn ir_lines(slot: usize, name: &str, wav: &[u8]) -> Result<Vec<String>> {
    ir_lines_sized(slot, name, wav, IR_CHUNK)
}

/// [`ir_lines`] for a list whose `chunk` is `chunk` bytes.
pub fn ir_lines_sized(slot: usize, name: &str, wav: &[u8], chunk: usize) -> Result<Vec<String>> {
    let samples = ir_samples(&parse_wav(wav)?)?;
    Ok(ir_chunks_sized(name, &samples, chunk)?
        .iter()
        .enumerate()
        .map(|(c, h)| {
            format!("dwrite {IR_LIST}:{{\"index\":{slot},\"chunk\":{c},\"value\":\"{h}\"}}")
        })
        .collect())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A WAV file in memory: 16-bit PCM, or 32-bit float when `float`.
    pub fn wav(rate: u32, channels: u16, samples: &[f32], float: bool) -> Vec<u8> {
        let bits: u16 = if float { 32 } else { 16 };
        let data: Vec<u8> = samples
            .iter()
            .flat_map(|s| {
                if float {
                    s.to_le_bytes().to_vec()
                } else {
                    ((s * 32767.0) as i16).to_le_bytes().to_vec()
                }
            })
            .collect();
        let mut b = b"RIFF".to_vec();
        b.extend((36 + data.len() as u32).to_le_bytes());
        b.extend(b"WAVEfmt ");
        b.extend(16u32.to_le_bytes());
        b.extend((if float { 3u16 } else { 1u16 }).to_le_bytes());
        b.extend(channels.to_le_bytes());
        b.extend(rate.to_le_bytes());
        b.extend((rate * u32::from(channels) * u32::from(bits / 8)).to_le_bytes());
        b.extend((channels * bits / 8).to_le_bytes());
        b.extend(bits.to_le_bytes());
        b.extend(b"data");
        b.extend((data.len() as u32).to_le_bytes());
        b.extend(data);
        b
    }

    /// A decaying click, long enough to be an IR.
    pub fn click(n: usize) -> Vec<f32> {
        (0..n)
            .map(|i| {
                if i < 4 {
                    0.1 * (i + 1) as f32
                } else {
                    0.5 * (-(i as f32) / 300.0).exp() * if i % 2 == 0 { 1.0 } else { -0.6 }
                }
            })
            .collect()
    }

    #[test]
    fn reads_pcm_16_24_32_and_float() {
        let f = wav(48_000, 1, &[0.5, -0.5], true);
        assert_eq!(
            parse_wav(&f).unwrap(),
            Wav {
                rate: 48_000,
                channels: 1,
                samples: vec![0.5, -0.5]
            }
        );
        let p = parse_wav(&wav(44_100, 2, &[0.5, -0.25], false)).unwrap();
        assert_eq!((p.rate, p.channels), (44_100, 2));
        assert!((p.samples[0] - 0.5).abs() < 1e-4 && (p.samples[1] + 0.25).abs() < 1e-4);
        // 24-bit: 0x400000 is half scale, 0xC00000 is minus half
        let mut w = wav(48_000, 1, &[0.0], true);
        w.truncate(36);
        w[20] = 1; // PCM
        w[34] = 24; // bits
        w.extend(b"data");
        w.extend(6u32.to_le_bytes());
        w.extend([0x00, 0x00, 0x40, 0x00, 0x00, 0xC0]);
        let s = parse_wav(&w).unwrap().samples;
        assert_eq!(s, vec![0.5, -0.5]);
        // 32-bit integer
        let mut w = wav(48_000, 1, &[0.0], true);
        w.truncate(36);
        w[20] = 1;
        w.extend(b"data");
        w.extend(4u32.to_le_bytes());
        w.extend(0x4000_0000i32.to_le_bytes());
        assert_eq!(parse_wav(&w).unwrap().samples, vec![0.5]);
    }

    #[test]
    fn skips_other_chunks_and_odd_padding() {
        let mut w = wav(48_000, 1, &[0.25], true);
        let tail = w.split_off(36); // the data chunk
        w.extend(b"LIST");
        w.extend(3u32.to_le_bytes());
        w.extend([1, 2, 3, 0]); // odd size plus its pad byte
        w.extend(tail);
        assert_eq!(parse_wav(&w).unwrap().samples, vec![0.25]);
    }

    #[test]
    fn refuses_what_is_not_a_usable_wav() {
        assert!(parse_wav(b"not a wav").is_err());
        assert!(parse_wav(&[]).is_err());
        let mut no_data = wav(48_000, 1, &[0.5], true);
        no_data.truncate(36);
        assert!(parse_wav(&no_data)
            .unwrap_err()
            .to_string()
            .contains("no audio data"));
        let mut bits8 = wav(48_000, 1, &[0.5], false);
        bits8[34] = 8;
        assert!(parse_wav(&bits8)
            .unwrap_err()
            .to_string()
            .contains("unsupported WAV format"));
        let mut zero_ch = wav(48_000, 1, &[0.5], true);
        zero_ch[22] = 0;
        assert!(parse_wav(&zero_ch).is_err());
        // a data size that claims more than the file holds is read as far as it goes
        let mut cut = wav(48_000, 1, &[0.5, 0.5, 0.5], true);
        cut.truncate(cut.len() - 4);
        assert_eq!(parse_wav(&cut).unwrap().samples.len(), 2);
    }

    #[test]
    fn keeps_2048_samples_at_unit_energy() {
        let s = ir_samples(&parse_wav(&wav(48_000, 1, &click(3000), true)).unwrap()).unwrap();
        assert_eq!(s.len(), IR_SAMPLES);
        let e: f64 = s.iter().map(|x| f64::from(*x).powi(2)).sum();
        assert!((e - 1.0).abs() < 1e-6, "{e}");
        // the shape is kept: only the level changes
        let c = click(3000);
        let k = s[10] / c[10];
        assert!((s[100] / c[100] - k).abs() < 1e-3 * k.abs());
    }

    #[test]
    fn refuses_cases_that_were_not_captured() {
        let ok = click(3000);
        let e = |w: Vec<u8>| ir_samples(&parse_wav(&w).unwrap()).unwrap_err().to_string();
        assert!(e(wav(44_100, 1, &ok, true)).contains("44100 Hz"));
        assert!(e(wav(96_000, 1, &ok, true)).contains("48 kHz"));
        assert!(e(wav(48_000, 2, &ok, true)).contains("2 channels"));
        assert!(e(wav(48_000, 1, &click(2047), true)).contains("2047 samples"));
        assert!(e(wav(48_000, 1, &vec![0.0; 3000], true)).contains("silent"));
        // exactly 2048 is enough
        assert!(ir_samples(&parse_wav(&wav(48_000, 1, &click(2048), true)).unwrap()).is_ok());
    }

    #[test]
    fn names_are_checked() {
        for ok in ["A", "YA FDMN 412 BLND Mix 02", &"x".repeat(32)] {
            assert!(check_name(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            &"x".repeat(33),
            "tab\there",
            "café",
            " lead",
            "trail ",
            "new\nline",
        ] {
            assert!(check_name(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn requests_have_the_shape_voidx_sent() {
        let lines = ir_lines(
            22,
            "YA FDMN 412 BLND Mix 02",
            &wav(48_000, 1, &click(3000), true),
        )
        .unwrap();
        assert_eq!(lines.len(), 65);
        let first = &lines[0];
        assert!(
            first.starts_with(
                "dwrite root\\ir_list:{\"index\":22,\"chunk\":0,\"value\":\"59412046444d4e20"
            ),
            "{first}"
        );
        // header: 128 bytes (256 hex chars), name then zeros
        let hexval = |l: &str| {
            l.split("\"value\":\"")
                .nth(1)
                .unwrap()
                .trim_end_matches("\"}")
                .to_string()
        };
        let h = hexval(first);
        assert_eq!(h.len(), 256);
        assert!(h[46..].bytes().all(|b| b == b'0'));
        // 64 data chunks of 128 bytes, numbered 1..=64
        for (c, l) in lines.iter().enumerate().skip(1) {
            assert!(l.contains(&format!("\"chunk\":{c},")));
            assert_eq!(hexval(l).len(), 256);
        }
        // the data reads back as the normalised samples
        let data: Vec<u8> = lines[1..]
            .iter()
            .flat_map(|l| {
                (0..128)
                    .map(|i| u8::from_str_radix(&hexval(l)[2 * i..2 * i + 2], 16).unwrap())
                    .collect::<Vec<_>>()
            })
            .collect();
        let back: Vec<f32> = data
            .chunks(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        assert_eq!(
            back,
            ir_samples(&parse_wav(&wav(48_000, 1, &click(3000), true)).unwrap()).unwrap()
        );
        assert!(ir_lines(0, "", &wav(48_000, 1, &click(3000), true)).is_err());
    }

    /// Re-check against a real capture: set `STOMP_IR_WAV` to a 48 kHz mono IR and `STOMP_IR_SENT` to the
    /// 8192 bytes VoidX sent for it as raw float32 (from `traces/capture.log`), then
    /// `cargo test -p stomp-core ir_matches_the_voidx_capture -- --ignored`. Verified 2026-12-06 on two York
    /// Audio IRs: the largest difference was 3.6e-8 (float32 rounding).
    #[test]
    #[ignore = "needs a real IR file and its capture (STOMP_IR_WAV, STOMP_IR_SENT)"]
    fn ir_matches_the_voidx_capture() {
        let wav = std::fs::read(std::env::var("STOMP_IR_WAV").unwrap()).unwrap();
        let sent = std::fs::read(std::env::var("STOMP_IR_SENT").unwrap()).unwrap();
        let mine = ir_samples(&parse_wav(&wav).unwrap()).unwrap();
        let theirs: Vec<f32> = sent
            .chunks(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        assert_eq!(theirs.len(), IR_SAMPLES);
        let worst = mine
            .iter()
            .zip(&theirs)
            .map(|(a, b)| (a - b).abs())
            .fold(0.0, f32::max);
        assert!(worst < 1e-6, "largest difference {worst}");
    }
}

#[cfg(test)]
mod chunk_size_tests {
    use super::*;

    #[test]
    fn the_data_is_cut_into_the_size_the_list_asks_for_after_a_128_byte_name() {
        let samples = vec![0.01f32; IR_SAMPLES];
        let small = ir_chunks_sized("x", &samples, 128).unwrap();
        assert_eq!((small.len(), small[1].len()), (65, 256));
        let big = ir_chunks_sized("x", &samples, 1024).unwrap();
        assert_eq!((big.len(), big[0].len(), big[1].len()), (9, 256, 2048)); // header, then 8 pieces
        assert_eq!(small[1..].concat(), big[1..].concat());
        assert!(ir_chunks_sized("x", &samples, 0).is_err());
        assert!(ir_chunks_sized("x", &samples, 1000).is_err());
    }
}
