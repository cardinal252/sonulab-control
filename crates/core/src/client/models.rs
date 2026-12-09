//! Reading a model back off the pedal, and renaming, deleting and reordering the models and IRs on it.
//!
//! The requests are what VoidX sent through the recording proxy on 2026-12-09 (amp list; see protocol.md): `dread`
//! chunk by chunk to download, a `dwrite` of a 128-byte name record at chunk -1 to rename, an all-zero record to
//! delete, and `dmove` to reorder. Every edit is checked first and read back afterwards. Edits are
//! `WriteKind::ModelEdit` (confirmed on a pedal for all three lists); reading is not a write.

use super::*;
use crate::irfile::{IR_CHUNK, IR_LIST};
use crate::namfile::{NAM_AMP_LIST, NAM_CHUNK, NAM_DRIVE_LIST, NAM_SLOT};
use std::io::Read;

fn is_list(list: &str) -> bool {
    matches!(list, NAM_AMP_LIST | NAM_DRIVE_LIST | IR_LIST)
}

fn names(tree: &Tree, list: &str) -> Result<Vec<String>> {
    if !is_list(list) {
        return Err(Error::Rejected(
            "that is not a model or IR list of the pedal".into(),
        ));
    }
    tree.strings(list)
        .ok_or_else(|| Error::Rejected("this pedal has no such list".into()))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// The `dwrite` that renames slot `slot`: the new name as a 128-byte record, NUL padded, at chunk -1.
pub(super) fn rename_line(list: &str, slot: usize, name: &str) -> String {
    let mut rec = name.as_bytes().to_vec();
    rec.resize(IR_CHUNK, 0);
    format!(
        "dwrite {list}:{{\"index\":{slot},\"chunk\":-1,\"value\":\"{}\"}}",
        hex(&rec)
    )
}

/// The `dwrite` that deletes slot `slot`: 128 zero bytes at chunk -1, as for a preset.
pub(super) fn delete_model_line(list: &str, slot: usize) -> String {
    format!(
        "dwrite {list}:{{\"index\":{slot},\"chunk\":-1,\"value\":\"{}\"}}",
        "0".repeat(2 * IR_CHUNK)
    )
}

impl<T: Transport> Client<T> {
    /// Read the NAM model in slot `slot` of the amp or drive list back off the pedal: `dread` chunks 1, 2, … (1024
    /// bytes each, the reply names the total), which join into the gzip stream VoidX uploads, which inflates to the model
    /// padded with zeros; the padding is cut off. `progress(done, total)` follows each chunk. Reading only: it changes
    /// nothing on the pedal. IRs cannot be read back: what the pedal returns for them was never captured.
    pub fn download_model(
        &mut self,
        tree: &Tree,
        list: &str,
        slot: usize,
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<Vec<u8>> {
        if list != NAM_AMP_LIST && list != NAM_DRIVE_LIST {
            return Err(Error::Rejected(
                "only NAM models can be read back off the pedal, not IRs".into(),
            ));
        }
        if names(tree, list)?.get(slot).is_none_or(String::is_empty) {
            return Err(Error::Rejected(format!("slot {slot} is empty")));
        }
        let mut gz: Vec<u8> = Vec::new();
        let mut size = 0usize;
        let mut total = 1usize;
        let mut c = 1usize;
        while c <= total {
            let line = format!("dread {list}:{{\"index\":{slot},\"chunk\":{c}}}");
            let reply = self.transport.request(&[line])?;
            let body = split_lines(&reply)
                .into_iter()
                .filter_map(|l| l.strip_prefix("dread "))
                .find_map(|l| split_path_json(l).1.and_then(|j| lenient_json(j).ok()))
                .ok_or_else(|| Error::Rejected(format!("the pedal sent nothing for chunk {c}")))?;
            if c == 1 {
                size = body.get("size").and_then(Value::as_u64).unwrap_or(0) as usize;
                if size == 0 || size > 2 * NAM_SLOT {
                    return Err(Error::Rejected(
                        "the pedal reported an unusable model size".into(),
                    ));
                }
                total = size.div_ceil(NAM_CHUNK);
            }
            let text = body.get("value").and_then(Value::as_str).unwrap_or("");
            if text.len() % 2 != 0 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(Error::Rejected(format!("chunk {c} is not hex data")));
            }
            gz.extend(
                (0..text.len() / 2)
                    .map(|k| u8::from_str_radix(&text[2 * k..2 * k + 2], 16).unwrap_or(0)),
            );
            progress(c, total);
            c += 1;
        }
        gz.truncate(size);
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(&gz[..])
            .take(NAM_SLOT as u64 + 1)
            .read_to_end(&mut out)
            .map_err(|e| {
                Error::Rejected(format!("the model from the pedal did not unpack: {e}"))
            })?;
        while out.last() == Some(&0) {
            out.pop();
        }
        if out.first() != Some(&b'{') {
            return Err(Error::Rejected(
                "what the pedal sent is not a NAM model".into(),
            ));
        }
        Ok(out)
    }

    /// Rename the model or IR in `slot` of `list`. Checks the name like an upload does, then reads the list back until
    /// the slot shows it. `WriteKind::ModelEdit`.
    pub fn rename_model(
        &mut self,
        tree: &mut Tree,
        list: &str,
        slot: usize,
        name: &str,
    ) -> Result<()> {
        self.rename_model_max(tree, list, slot, name, crate::irfile::NAME_MAX)
    }

    /// [`Client::rename_model`] allowing names up to `max` bytes (at most 127: the record is 128 bytes). For the
    /// command-line experiment that finds the pedal's real limit; the app keeps to 32.
    pub fn rename_model_max(
        &mut self,
        tree: &mut Tree,
        list: &str,
        slot: usize,
        name: &str,
        max: usize,
    ) -> Result<()> {
        let cur = names(tree, list)?;
        if cur.get(slot).is_none_or(String::is_empty) {
            return Err(Error::Rejected(format!("slot {slot} is empty")));
        }
        crate::irfile::check_name_max(name, max)?;
        if cur
            .iter()
            .enumerate()
            .any(|(i, n)| i != slot && n.eq_ignore_ascii_case(name))
        {
            return Err(Error::Rejected(format!(
                "there is already one called “{name}”"
            )));
        }
        self.transport.request(&[rename_line(list, slot, name)])?;
        self.poll_list(
            tree,
            list,
            |l| l.get(slot).is_some_and(|n| n == name),
            "rename it",
        )
    }

    /// Empty `slot` of `list` (the others stay where they are). `WriteKind::ModelEdit`.
    pub fn delete_model(&mut self, tree: &mut Tree, list: &str, slot: usize) -> Result<()> {
        if names(tree, list)?.get(slot).is_none_or(String::is_empty) {
            return Err(Error::Rejected(format!("slot {slot} is already empty")));
        }
        self.transport.request(&[delete_model_line(list, slot)])?;
        self.poll_list(
            tree,
            list,
            |l| l.get(slot).is_some_and(String::is_empty),
            "delete it",
        )
    }

    /// Move the entry in `from` to `to`, the ones in between closing up (as `dmove` does for presets). `WriteKind::ModelEdit`.
    pub fn move_model(
        &mut self,
        tree: &mut Tree,
        list: &str,
        from: usize,
        to: usize,
    ) -> Result<()> {
        let mut expect = names(tree, list)?;
        if from >= expect.len() || to >= expect.len() {
            return Err(Error::Rejected("slot out of range".into()));
        }
        if from == to {
            return Ok(());
        }
        let item = expect.remove(from);
        expect.insert(to, item);
        let line = format!(
            "dmove {list}:{}",
            serde_json::json!({"index": from, "index2": to})
        );
        self.transport.request(&[line])?;
        self.poll_list(tree, list, |l| l == expect.as_slice(), "reorder them")
    }

    fn poll_list(
        &mut self,
        tree: &mut Tree,
        list: &str,
        done: impl Fn(&[String]) -> bool,
        what: &str,
    ) -> Result<()> {
        for tries in 1..=STORE_POLLS {
            self.refresh_changes(tree, list)?;
            if tree.strings(list).is_some_and(|l| done(&l)) {
                return Ok(());
            }
            if tries < STORE_POLLS {
                std::thread::sleep(STORE_POLL_EVERY);
            }
        }
        Err(Error::Rejected(format!(
            "the pedal did not {what}: check the pedal before trying again"
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sim::SimDevice;

    const FX: &str = include_str!("../../../../tests/fixtures/pro_tree.txt");

    fn setup() -> (Client<SimDevice>, Tree) {
        let d = SimDevice::from_browse(FX).unwrap();
        let tree = Tree::from_browse(FX).unwrap();
        (Client::new(d), tree)
    }

    fn sample() -> Vec<u8> {
        br#"{"version":"0.5.4","architecture":"WaveNet","weights":[0.5,0.25]}"#.to_vec()
    }

    fn first_empty(tree: &Tree, list: &str) -> usize {
        tree.strings(list)
            .unwrap()
            .iter()
            .position(String::is_empty)
            .unwrap()
    }

    #[test]
    fn a_model_uploaded_comes_back_the_same() {
        let (mut c, mut tree) = setup();
        let slot = first_empty(&tree, NAM_AMP_LIST);
        c.upload_model_with(
            &mut tree,
            NAM_AMP_LIST,
            slot,
            "Round Trip",
            &sample(),
            &mut |_, _| {},
        )
        .unwrap();
        let mut steps = 0;
        let back = c
            .download_model(&tree, NAM_AMP_LIST, slot, &mut |_, _| steps += 1)
            .unwrap();
        assert_eq!(back, sample());
        assert!(steps > 1);
    }

    #[test]
    fn a_model_the_simulator_made_up_still_downloads_as_a_nam_file() {
        let (mut c, tree) = setup();
        let back = c
            .download_model(&tree, NAM_AMP_LIST, 0, &mut |_, _| {})
            .unwrap();
        assert!(back.starts_with(b"{") && serde_json::from_slice::<Value>(&back).is_ok());
    }

    #[test]
    fn download_refuses_irs_empty_slots_and_unknown_lists() {
        let (mut c, tree) = setup();
        let empty = first_empty(&tree, NAM_AMP_LIST);
        assert!(c.download_model(&tree, IR_LIST, 0, &mut |_, _| {}).is_err());
        assert!(c
            .download_model(&tree, NAM_AMP_LIST, empty, &mut |_, _| {})
            .is_err());
        assert!(c
            .download_model(&tree, "root\\presets", 0, &mut |_, _| {})
            .is_err());
    }

    #[test]
    fn rename_delete_and_move_change_the_list_and_carry_the_data() {
        let (mut c, mut tree) = setup();
        let slot = first_empty(&tree, NAM_AMP_LIST);
        c.upload_model_with(
            &mut tree,
            NAM_AMP_LIST,
            slot,
            "Old Name",
            &sample(),
            &mut |_, _| {},
        )
        .unwrap();
        c.rename_model(&mut tree, NAM_AMP_LIST, slot, "New Name")
            .unwrap();
        assert_eq!(tree.strings(NAM_AMP_LIST).unwrap()[slot], "New Name");
        // the data stayed with the slot
        assert_eq!(
            c.download_model(&tree, NAM_AMP_LIST, slot, &mut |_, _| {})
                .unwrap(),
            sample()
        );
        // reorder: it moves, and its data goes with it
        c.move_model(&mut tree, NAM_AMP_LIST, slot, slot + 1)
            .unwrap();
        assert_eq!(tree.strings(NAM_AMP_LIST).unwrap()[slot + 1], "New Name");
        assert_eq!(
            c.download_model(&tree, NAM_AMP_LIST, slot + 1, &mut |_, _| {})
                .unwrap(),
            sample()
        );
        // delete empties the slot and nothing else
        let before = tree.strings(NAM_AMP_LIST).unwrap();
        c.delete_model(&mut tree, NAM_AMP_LIST, slot + 1).unwrap();
        let after = tree.strings(NAM_AMP_LIST).unwrap();
        assert_eq!(after[slot + 1], "");
        assert_eq!(before.iter().zip(&after).filter(|(a, b)| a != b).count(), 1);
    }

    #[test]
    fn edits_are_checked_before_anything_is_sent() {
        let (mut c, mut tree) = setup();
        let empty = first_empty(&tree, IR_LIST);
        let other = tree.strings(IR_LIST).unwrap()[1].clone();
        assert!(c.rename_model(&mut tree, IR_LIST, empty, "X").is_err()); // empty slot
        assert!(c.rename_model(&mut tree, IR_LIST, 0, "").is_err()); // bad name
        assert!(c
            .rename_model(&mut tree, IR_LIST, 0, &other.to_uppercase())
            .is_err()); // name taken
        assert!(c.delete_model(&mut tree, IR_LIST, empty).is_err());
        assert!(c.move_model(&mut tree, IR_LIST, 0, 9999).is_err());
        assert!(c.rename_model(&mut tree, "root\\presets", 0, "X").is_err());
        // renaming a slot to its own name (even in other case) is allowed
        let own = tree.strings(IR_LIST).unwrap()[0].clone();
        assert!(c.rename_model(&mut tree, IR_LIST, 0, &own).is_ok());
    }

    #[test]
    fn the_rename_and_delete_requests_are_the_captured_ones() {
        let l = rename_line(NAM_AMP_LIST, 29, "Fig Fnd Dlx HG 11123");
        assert!(l.starts_with("dwrite root\\nam_amp:{\"index\":29,\"chunk\":-1,\"value\":\"46696720466e6420446c78204847203131313233"));
        assert_eq!(
            l.len(),
            "dwrite root\\nam_amp:{\"index\":29,\"chunk\":-1,\"value\":\"\"}".len() + 256
        );
        assert!(delete_model_line(NAM_AMP_LIST, 32)
            .contains(&format!("\"value\":\"{}\"", "0".repeat(256))));
    }

    #[test]
    fn an_ir_goes_in_pieces_as_big_as_the_list_says() {
        // the fixture's IR list says chunk 128 (older firmware); a pedal read 2026-12-09 says 1024
        let new = FX.replace(
            "\"size\":8192,\"count\":50,\"chunk\":128",
            "\"size\":8192,\"count\":50,\"chunk\":1024",
        );
        assert_ne!(new, FX);
        let wav = crate::irfile::tests::wav(48_000, 1, &vec![0.1f32; 3000], false);
        let frames = |fixture: &str| {
            let d = SimDevice::from_browse(fixture).unwrap();
            let mut tree = Tree::from_browse(fixture).unwrap();
            let mut c = Client::new(d);
            let slot = first_empty(&tree, IR_LIST);
            c.upload_ir(&mut tree, slot, "Sized", &wav).unwrap();
            c.transport.frames_handled
        };
        let (old, big) = (frames(FX), frames(&new));
        assert!(
            old - big == 64 - 8,
            "{old} frames at chunk 128, {big} at chunk 1024"
        );
    }
}
