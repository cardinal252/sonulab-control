//! Installing firmware on a pedal that is in update mode.
//!
//! The wire format below was recorded from VoidX flashing a same-version `.upd` through the recording proxy over USB
//! on 2026-12-08 (`docs/firmware-update-capture.md`): `supd <size>` is answered with the chunk size the pedal wants;
//! then `upd <hex>` carries one chunk (lowercase hex, no separator) and is answered with the running total of bytes
//! received; the last answer equals the size. There is no end or commit request. The `.upd` file is an ELF image.
//!
//! Everything here is checked before anything is sent (update mode, an ELF file of a sane size), and the transfer stops
//! at the first answer that is not the expected running total. **Simulator only until the user has tried it on a
//! pedal**: `WriteKind::FirmwareUpdate` is refused on hardware (`policy.rs`).

use super::{Client, Transport};
use crate::error::{Error, Result};
use crate::frame::split_lines;
use crate::node::Tree;

/// The `root\sys\_ver` text of a pedal that is in update mode.
pub const UPDATE_MODE_VERSION: &str = "Update Mode";
/// A node only present in update mode (seen 2026-12-08; a normal pedal has none).
pub const UPDATE_MARKER: &str = "root\\sys\\_upd";
const VERSION: &str = "root\\sys\\_ver";

/// The biggest image accepted (a firmware image seen was about 6 MB).
pub const MAX_IMAGE: usize = 64 * 1024 * 1024;
/// The chunk size the pedal asked for when captured (VoidX sent exactly this many bytes per `upd`).
pub const SEEN_CHUNK: usize = 2048;
/// The biggest chunk size a pedal may ask for. A line holds two characters per byte.
pub const MAX_CHUNK: usize = 8192;

/// Is this pedal waiting for firmware? Both the marker node and the version text must say so.
pub fn in_update_mode(tree: &Tree) -> bool {
    tree.get(UPDATE_MARKER).is_some()
        && tree
            .get(VERSION)
            .and_then(|n| n.value.as_str())
            .is_some_and(|v| v == UPDATE_MODE_VERSION)
}

/// Refuse a file that cannot be a firmware image: empty, too big, or not an ELF file (the image seen was one).
pub fn check_image(bytes: &[u8]) -> Result<()> {
    if bytes.is_empty() {
        return Err(Error::Rejected("the firmware file is empty".into()));
    }
    if bytes.len() > MAX_IMAGE {
        return Err(Error::Rejected(format!(
            "the firmware file is {} bytes, more than the {MAX_IMAGE} allowed",
            bytes.len()
        )));
    }
    if !bytes.starts_with(b"\x7fELF") {
        return Err(Error::Rejected(
            "this is not a firmware (.upd) file: it does not start like one".into(),
        ));
    }
    Ok(())
}

/// The request that starts an update of `size` bytes.
pub fn start_line(size: usize) -> String {
    format!("supd {size}")
}

/// The request that carries one chunk.
pub fn chunk_line(chunk: &[u8]) -> String {
    let mut s = String::with_capacity(4 + chunk.len() * 2);
    s.push_str("upd ");
    for b in chunk {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// The bare number in a reply (`2048`, then the running totals); ignores blank lines and a leading `token …` line.
pub fn parse_count(reply: &str) -> Option<usize> {
    split_lines(reply)
        .into_iter()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("token "))
        .filter(|l| l.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|l| l.parse().ok())
}

impl<T: Transport> Client<T> {
    /// Send `image` to a pedal in update mode, calling `progress(bytes sent, total)` after each acknowledged chunk
    /// (`0` first). `tree` is only read, to confirm update mode. Stops with an error at the first answer that is not the
    /// expected running total; the pedal then stays in update mode, so the update can be started again.
    ///
    /// **Writes the pedal's firmware.** The app and the CLI gate it (`WriteKind::FirmwareUpdate`); this function does not.
    /// The new firmware becomes active after the pedal is switched off and on again.
    pub fn firmware_update_with(
        &mut self,
        tree: &Tree,
        image: &[u8],
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<()> {
        check_image(image)?;
        if !in_update_mode(tree) {
            return Err(Error::Rejected(
                "the pedal is not in update mode (switch it off, wait ten seconds, switch it on and hold UPD at the logo)".into(),
            ));
        }
        let total = image.len();
        let reply = self.transport.request(&[start_line(total)])?;
        let chunk = parse_count(&reply)
            .filter(|c| (1..=MAX_CHUNK).contains(c))
            .ok_or_else(|| {
                Error::Protocol(format!(
                    "the pedal did not say how to send the update (it answered {} characters)",
                    reply.len()
                ))
            })?;
        progress(0, total);
        let mut sent = 0usize;
        for piece in image.chunks(chunk) {
            let reply = self.transport.request(&[chunk_line(piece)])?;
            sent += piece.len();
            match parse_count(&reply) {
                Some(n) if n == sent => progress(sent, total),
                Some(n) => {
                    return Err(Error::Protocol(format!(
                        "the pedal says it has {n} bytes after {sent} were sent; stopped"
                    )))
                }
                None => {
                    return Err(Error::Protocol(format!(
                        "the pedal gave no byte count after {sent} bytes; stopped"
                    )))
                }
            }
        }
        Ok(())
    }

    /// [`Client::firmware_update_with`] without progress.
    pub fn firmware_update(&mut self, tree: &Tree, image: &[u8]) -> Result<()> {
        self.firmware_update_with(tree, image, &mut |_, _| {})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sim::SimDevice;

    const UPDATE_TREE: &str = include_str!("../../../../tests/fixtures/pro_update_mode_tree.txt");
    const NORMAL_TREE: &str = include_str!("../../../../tests/fixtures/pro_tree.txt");

    fn image(len: usize) -> Vec<u8> {
        let mut v = b"\x7fELF".to_vec();
        v.extend((0..len.saturating_sub(4)).map(|i| (i % 251) as u8));
        v
    }

    fn update_pedal() -> (Client<SimDevice>, Tree) {
        let sim = SimDevice::from_browse(UPDATE_TREE).unwrap();
        let tree = sim.tree().clone();
        (Client::new(sim), tree)
    }

    #[test]
    fn lines_match_what_was_captured() {
        assert_eq!(start_line(5981560), "supd 5981560");
        assert_eq!(
            chunk_line(&[0x7f, 0x45, 0x4c, 0x46, 0x00, 0xab]),
            "upd 7f454c4600ab"
        );
        assert_eq!(parse_count("2048"), Some(2048));
        assert_eq!(parse_count("token ABCD n\r\n4096"), Some(4096));
        assert_eq!(parse_count(""), None);
        assert_eq!(parse_count("supd 5 y"), None);
    }

    #[test]
    fn update_mode_needs_both_the_marker_and_the_version() {
        assert!(in_update_mode(&Tree::from_browse(UPDATE_TREE).unwrap()));
        assert!(!in_update_mode(&Tree::from_browse(NORMAL_TREE).unwrap()));
    }

    #[test]
    fn a_file_must_look_like_a_firmware_image() {
        assert!(check_image(&image(100)).is_ok());
        assert!(check_image(b"").is_err());
        assert!(check_image(b"PK\x03\x04zip").is_err());
        assert!(check_image(&vec![0x7f; MAX_IMAGE + 1]).is_err());
    }

    #[test]
    fn a_whole_image_goes_across_in_chunks_and_the_pedal_receives_all_of_it() {
        let (mut c, tree) = update_pedal();
        let img = image(5 * SEEN_CHUNK + 1400); // a short last chunk, as captured
        let mut seen = Vec::new();
        c.firmware_update_with(&tree, &img, &mut |d, t| seen.push((d, t)))
            .unwrap();
        assert_eq!(seen.first(), Some(&(0, img.len())));
        assert_eq!(seen.last(), Some(&(img.len(), img.len())));
        assert_eq!(seen.len(), 1 + 6);
        assert_eq!(c.into_inner().firmware_received(), Some(img));
    }

    #[test]
    fn a_normal_pedal_is_refused_before_anything_is_sent() {
        let sim = SimDevice::from_browse(NORMAL_TREE).unwrap();
        let tree = sim.tree().clone();
        let mut c = Client::new(sim);
        let e = c.firmware_update(&tree, &image(10)).unwrap_err();
        assert!(e.to_string().contains("update mode"), "{e}");
        assert_eq!(c.into_inner().frames_handled, 0);
    }

    #[test]
    fn a_wrong_file_is_refused_before_anything_is_sent() {
        let (mut c, tree) = update_pedal();
        assert!(c.firmware_update(&tree, b"not firmware").is_err());
        assert_eq!(c.into_inner().frames_handled, 0);
    }

    /// Answers from the real simulator, except that one reply is changed.
    struct Faulty {
        sim: SimDevice,
        n: usize,
        at: usize,
        make: fn(String) -> String,
    }
    impl Transport for Faulty {
        fn request(&mut self, lines: &[String]) -> Result<String> {
            let r = self.sim.request(lines)?;
            self.n += 1;
            Ok(if self.n == self.at { (self.make)(r) } else { r })
        }
    }

    fn faulty(at: usize, make: fn(String) -> String) -> (Client<Faulty>, Tree) {
        let sim = SimDevice::from_browse(UPDATE_TREE).unwrap();
        let tree = sim.tree().clone();
        (
            Client::new(Faulty {
                sim,
                n: 0,
                at,
                make,
            }),
            tree,
        )
    }

    #[test]
    fn a_wrong_running_total_stops_the_transfer() {
        let (mut c, tree) = faulty(3, |_| "1".into()); // the 2nd chunk's answer
        let e = c
            .firmware_update(&tree, &image(4 * SEEN_CHUNK))
            .unwrap_err();
        assert!(e.to_string().contains("stopped"), "{e}");
        let sent = c.into_inner().sim.firmware_received_len();
        assert_eq!(
            sent,
            2 * SEEN_CHUNK,
            "nothing went out after the bad answer"
        );
    }

    #[test]
    fn no_answer_to_the_start_or_a_silly_chunk_size_sends_nothing() {
        for make in [
            (|_| String::new()) as fn(String) -> String,
            |_| "0".into(),
            |_| "999999".into(),
            |_| "nope".into(),
        ] {
            let (mut c, tree) = faulty(1, make);
            assert!(c.firmware_update(&tree, &image(5000)).is_err());
            assert_eq!(c.into_inner().sim.firmware_received_len(), 0);
        }
    }

    #[test]
    fn a_missing_answer_to_a_chunk_stops_the_transfer() {
        let (mut c, tree) = faulty(2, |_| String::new());
        let e = c
            .firmware_update(&tree, &image(3 * SEEN_CHUNK))
            .unwrap_err();
        assert!(e.to_string().contains("no byte count"), "{e}");
    }
}
