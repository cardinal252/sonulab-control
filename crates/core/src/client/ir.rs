//! Sending an impulse response to an empty IR slot.

use super::*;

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
        let list: Vec<String> = tree
            .strings(crate::irfile::IR_LIST)
            .ok_or_else(|| Error::Rejected("this pedal has no IR list".into()))?;
        match list.get(slot) {
            None => return Err(Error::Rejected(format!("there is no IR slot {slot}"))),
            Some(n) if !n.is_empty() => {
                return Err(Error::Rejected(format!(
                    "IR slot {slot} already holds “{n}”; pick an empty slot"
                )))
            }
            Some(_) => {}
        }
        crate::irfile::check_name(name)?;
        if list.iter().any(|n| n.eq_ignore_ascii_case(name)) {
            return Err(Error::Rejected(format!(
                "there is already an IR called “{name}”"
            )));
        }
        let lines = crate::irfile::ir_lines(slot, name, wav)?;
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
                return Err(Error::Rejected(format!(
                    "the pedal did not acknowledge chunk {c} of {}: check the IR list before trying again",
                    lines.len() - 1
                )));
            }
            progress(c + 1, lines.len());
        }
        let mut changes = Vec::new();
        for tries in 1..=STORE_POLLS {
            changes.extend(self.refresh_changes(tree, crate::irfile::IR_LIST)?);
            let shown = tree
                .get(crate::irfile::IR_LIST)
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
        Err(Error::Rejected(
            "the IR was sent but the pedal does not list it: check the pedal before trying again"
                .into(),
        ))
    }
}
