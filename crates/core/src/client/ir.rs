//! Sending an impulse response, or a NAM model, to an empty slot.

use super::*;

/// What a send puts where, for the messages.
struct Target {
    list: &'static str,
    noun: &'static str,
    article_noun: &'static str,
}
const IR: Target = Target {
    list: crate::irfile::IR_LIST,
    noun: "IR",
    article_noun: "an IR",
};
const MODEL: Target = Target {
    list: crate::namfile::NAM_AMP_LIST,
    noun: "model",
    article_noun: "a model",
};

impl<T: Transport> Client<T> {
    /// Put an IR in the empty IR slot `slot` under `name`: the `dwrite` chunks VoidX sent (a name header, then the
    /// first 2048 samples at unit energy; see `irfile`), each of which must be acknowledged, then the list is read
    /// back until the name shows in that slot. Everything is checked before the first chunk goes out, so a refused
    /// file or slot changes nothing. `WriteKind::IrUpload`: confirmed over USB 2026-12-06 (the real pedal
    /// acknowledges each chunk with the next number).
    pub fn upload_ir(
        &mut self,
        tree: &mut Tree,
        slot: usize,
        name: &str,
        wav: &[u8],
    ) -> Result<Vec<(String, Value)>> {
        self.upload_ir_with(tree, slot, name, wav, &mut |_, _| {})
    }

    /// [`Client::upload_ir`], calling `progress(done, total)` after each acknowledged chunk (0 of `total` first),
    /// so a slow link (Bluetooth) can show how far along it is.
    pub fn upload_ir_with(
        &mut self,
        tree: &mut Tree,
        slot: usize,
        name: &str,
        wav: &[u8],
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<Vec<(String, Value)>> {
        // The data pieces are as big as the list says (`chunk`): 1024 on a pedal read 2026-12-09, 128 on the older
        // capture and the fixture; a wrong size is refused by the pedal at the first data chunk.
        let chunk = tree
            .get(crate::irfile::IR_LIST)
            .and_then(|n| n.meta.get("chunk").and_then(Value::as_u64))
            .map_or(crate::irfile::IR_CHUNK, |c| c as usize);
        let lines = crate::irfile::ir_lines_sized(slot, name, wav, chunk)?;
        self.send_to_slot(tree, &IR, slot, name, lines, progress)
    }

    /// Put a NAM model in the empty slot `slot` of the amp or drive list `list` under `name`: the `dwrite` chunks of
    /// `namfile` (a name header, then the gzip of the model padded to 1 MiB), each acknowledged, then the list is
    /// read back until the name shows. Checked before anything goes out, like [`Client::upload_ir`].
    /// `WriteKind::ModelUpload`: SIMULATOR ONLY. The format is decoded from VoidX captures (one model went to a real
    /// pedal through the proxy), but this writer has not been tried on one, and the pedal might not accept another
    /// deflate encoder's stream.
    pub fn upload_model_with(
        &mut self,
        tree: &mut Tree,
        list: &str,
        slot: usize,
        name: &str,
        nam: &[u8],
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<Vec<(String, Value)>> {
        let target = Target {
            list: match list {
                crate::namfile::NAM_AMP_LIST => crate::namfile::NAM_AMP_LIST,
                crate::namfile::NAM_DRIVE_LIST => crate::namfile::NAM_DRIVE_LIST,
                _ => {
                    return Err(Error::Rejected(
                        "models go in the amp or the drive list".into(),
                    ))
                }
            },
            ..MODEL
        };
        let lines = crate::namfile::nam_lines(list, slot, name, nam)?;
        self.send_to_slot(tree, &target, slot, name, lines, progress)
    }

    fn send_to_slot(
        &mut self,
        tree: &mut Tree,
        what: &Target,
        slot: usize,
        name: &str,
        lines: Vec<String>,
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<Vec<(String, Value)>> {
        let list: Vec<String> = tree
            .strings(what.list)
            .ok_or_else(|| Error::Rejected(format!("this pedal has no {} list", what.noun)))?;
        match list.get(slot) {
            None => {
                return Err(Error::Rejected(format!(
                    "there is no {} slot {slot}",
                    what.noun
                )))
            }
            Some(n) if !n.is_empty() => {
                return Err(Error::Rejected(format!(
                    "{} slot {slot} already holds “{n}”; pick an empty slot",
                    what.noun
                )))
            }
            Some(_) => {}
        }
        crate::irfile::check_name(name)?;
        if list.iter().any(|n| n.eq_ignore_ascii_case(name)) {
            return Err(Error::Rejected(format!(
                "there is already {} called “{name}”",
                what.article_noun
            )));
        }
        progress(0, lines.len());
        for (c, line) in lines.iter().enumerate() {
            let reply = self.transport.request(std::slice::from_ref(line))?;
            // The real pedal answers with the NEXT chunk number (-1 after the last); the fake echoes this one.
            let next = if c + 1 == lines.len() {
                -1
            } else {
                c as i64 + 1
            };
            let acked = |n: i64| {
                reply.contains(&format!("\"chunk\":{n},"))
                    || reply.contains(&format!("\"chunk\":{n}}}"))
            };
            if !acked(c as i64) && !acked(next) {
                // The reply is only an echo of the request without its value, so it is safe to show.
                let got: String = reply.chars().take(160).collect();
                return Err(Error::Rejected(format!(
                    "the pedal did not acknowledge chunk {c} of {}: check the {} list before trying again (it answered {got:?})",
                    lines.len() - 1,
                    what.noun
                )));
            }
            progress(c + 1, lines.len());
        }
        let mut changes = Vec::new();
        for tries in 1..=STORE_POLLS {
            changes.extend(self.refresh_changes(tree, what.list)?);
            let shown = tree
                .get(what.list)
                .and_then(|n| n.value.as_array())
                .and_then(|a| a.get(slot))
                .and_then(Value::as_str)
                .is_some_and(|n| n == name);
            if shown {
                return Ok(changes);
            }
            if tries < STORE_POLLS {
                std::thread::sleep(STORE_POLL_EVERY);
            }
        }
        Err(Error::Rejected(format!(
            "the {} was sent but the pedal does not list it: check the pedal before trying again",
            what.noun
        )))
    }
}
