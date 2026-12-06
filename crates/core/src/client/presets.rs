//! Saving, moving, storing and deleting presets.

use super::*;

/// The request that deletes a preset slot, in VoidX's key order (`index`, `chunk`, `value`): a `dwrite`
/// of 128 zero bytes (256 hex digits) to the slot's record.
pub(super) fn delete_line(slot: usize) -> String {
    format!(
        "dwrite root\\presets:{{\"index\":{slot},\"chunk\":-1,\"value\":\"{}\"}}",
        "0".repeat(256)
    )
}

/// The checks before a preset is stored (shared by save as and New, so nothing is changed on the pedal if
/// the name or the slot is wrong).
pub(super) fn check_store(tree: &Tree, name: &str, target: Option<usize>) -> Result<()> {
    if name.is_empty() || name.len() > 32 || name.chars().any(char::is_control) {
        return Err(Error::Rejected(
            "a preset name must be 1 to 32 characters".into(),
        ));
    }
    let list = preset_names(tree);
    if list.iter().any(|p| p.eq_ignore_ascii_case(name)) {
        return Err(Error::Rejected(format!(
            "a preset called {name:?} already exists"
        )));
    }
    if !list.iter().any(String::is_empty) {
        return Err(Error::Rejected("every preset slot is in use".into()));
    }
    if let Some(t) = target {
        if list.get(t).is_none_or(|p| !p.is_empty()) {
            return Err(Error::Rejected("that preset slot is not empty".into()));
        }
    }
    Ok(())
}

/// The save request exactly as VoidX sends it, with `value` BEFORE `save`: `serde_json` sorts keys, which would
/// put `save` first, and on the real pedal a save sent that way did nothing (2026-12-05) while VoidX's order
/// stored the preset.
pub(super) fn save_line(name: &str) -> String {
    format!(
        "write root\\app\\preset:{{\"value\":{},\"save\":\"save\"}}",
        Value::from(name)
    )
}

/// The names in `root\presets` by slot, an empty string for an empty slot.
pub fn preset_names(tree: &Tree) -> Vec<String> {
    tree.strings("root\\presets").unwrap_or_default()
}

impl<T: Transport> Client<T> {
    /// Store the current state in the selected preset slot: `write root\app\preset` with the
    /// preset's own name and `"save":"save"` (the shape VoidX builds: `{"value":"<name>","save":"save"}`).
    /// The pedal's reply is not proof, so the preset is read back and must still be the same one.
    pub fn save_preset(&mut self, tree: &Tree) -> Result<()> {
        let current = tree
            .get("root\\app\\preset")
            .map(|n| n.value.clone())
            .unwrap_or(Value::Null);
        let name = current
            .as_str()
            .filter(|n| !n.is_empty())
            .ok_or_else(|| Error::Rejected("no preset is selected".into()))?;
        let line = save_line(name);
        self.transport.request(&[line])?;
        let held = self.read_value("root\\app\\preset")?;
        if held.as_str() != Some(name) {
            return Err(Error::Rejected(format!(
                "the pedal now reports preset {held}, not {name:?}: check the pedal before saving again"
            )));
        }
        Ok(())
    }

    /// Reorder presets: `dmove root\presets:{"index":i,"index2":j}` (captured from VoidX on a pedal
    /// 2026-12-05; adjacent moves only so far). The pedal echoes the request, so the list is read back.
    pub fn move_preset(&mut self, tree: &mut Tree, from: usize, to: usize) -> Result<()> {
        let n = tree
            .get("root\\presets")
            .and_then(|n| n.value.as_array().map(Vec::len))
            .unwrap_or(0);
        if from >= n || to >= n {
            return Err(Error::Rejected("preset index out of range".into()));
        }
        let line = format!(
            "dmove root\\presets:{}",
            serde_json::json!({"index": from, "index2": to})
        );
        // The pedal echoes the request (captured 2026-12-05) rather than returning the list, and may finish
        // a moment later, so read the list back until it shows the move (take it out of `from`, put it in
        // `to`, the others close up), looking again for a few seconds.
        let mut expect = preset_names(tree);
        let item = expect.remove(from);
        expect.insert(to, item);
        self.transport.request(&[line])?;
        let mut tries = 0;
        loop {
            self.refresh(tree, "root\\presets")?;
            tries += 1;
            if preset_names(tree) == expect {
                return Ok(());
            }
            if tries >= STORE_POLLS {
                return Err(Error::Rejected(
                    "the pedal did not reorder the presets as asked: check the pedal before trying again"
                        .into(),
                ));
            }
            std::thread::sleep(STORE_POLL_EVERY);
        }
    }

    /// Swap two presets' slots as two `dmove`s (see [`Client::move_preset`]): `a` moves to `b`, then the one that was pushed along goes to `a`.
    pub fn swap_presets(&mut self, tree: &mut Tree, a: usize, b: usize) -> Result<()> {
        if a == b {
            return Ok(());
        }
        let (lo, hi) = (a.min(b), a.max(b));
        self.move_preset(tree, lo, hi)?;
        self.move_preset(tree, hi - 1, lo)
    }

    /// Make the working preset blank, the way VoidX's Clear Chain does (captured 2026-12-05; there is no
    /// special request, VoidX does it from its side): write a router with every slot that is not fixed
    /// emptied, then write every parameter of the blocks that remain (the fixed ones: amp, delay, reverb) to
    /// its default. Only values that differ are written. Nothing is stored: the stored preset keeps its
    /// sound until it is saved. Returns every changed value.
    pub fn blank_chain(&mut self, tree: &mut Tree) -> Result<Vec<(String, Value)>> {
        let cur = crate::chain::Chain::from_tree(tree)?;
        let mut blank = cur.clone();
        for (slot, fixed) in blank.slots.iter_mut().zip(&cur.fixed) {
            if !fixed {
                slot.clear();
            }
        }
        let mut changes = Vec::new();
        if blank != cur {
            changes.extend(self.set_chain(tree, &blank.to_value())?);
        }
        let mut todo: Vec<(String, Value)> = Vec::new();
        for block in blank.slots.iter().filter(|s| !s.is_empty()) {
            for n in tree.subtree(block) {
                let def = match &n.kind {
                    crate::node::Kind::Float { def, .. } => {
                        if n.value.as_f64().is_some_and(|v| (v - def).abs() > 1e-9) {
                            Some(Value::from(*def))
                        } else {
                            None
                        }
                    }
                    crate::node::Kind::Enum { def: Some(d), .. } => {
                        (n.value.as_str() != Some(d.as_str())).then(|| Value::from(d.as_str()))
                    }
                    _ => None,
                };
                if let Some(d) = def {
                    if tree.validate_write(&n.path, &d).is_ok() {
                        todo.push((n.path.clone(), d));
                    }
                }
            }
        }
        for (path, v) in todo {
            let reported = self.write_checked(tree, &path, &v)?;
            changes.push((path, reported));
        }
        Ok(changes)
    }

    /// A new, blank preset: check the name and slot, blank the working sound ([`Client::blank_chain`]), then
    /// store it under `name` (save as, see [`Client::store_preset`]). If the store fails the working sound
    /// is left blank but the stored presets are untouched, and the error says so.
    pub fn new_preset(
        &mut self,
        tree: &mut Tree,
        name: &str,
        target: Option<usize>,
    ) -> Result<(usize, Vec<(String, Value)>)> {
        check_store(tree, name.trim(), target)?;
        let mut changes = self.blank_chain(tree)?;
        match self.store_preset(tree, name, target) {
            Ok((slot, more)) => {
                changes.extend(more);
                Ok((slot, changes))
            }
            Err(e) => Err(Error::Rejected(format!(
                "{e}; the working sound was blanked, select a preset to get it back"
            ))),
        }
    }

    /// Store the current sound as a new preset (the Empty-row pencil in the app). The write is the plain
    /// save with a new name, `write root\app\preset:{"value":"<name>","save":"save"}`, seen from VoidX
    /// against the fake pedal. **The real pedal did NOT store it** (2026-12-05: list unchanged, active preset
    /// blanked), so this is simulator only until the real write is captured. The pedal (VoidX against it)
    /// puts a save as in the first empty slot, so `target` (a chosen empty slot) is reached by swapping the
    /// new preset with that empty slot afterwards (two unconfirmed `dmove`s). The result is read back from
    /// the pedal and must show the name in the list and as the active preset. Returns the slot used and
    /// every changed value.
    pub fn store_preset(
        &mut self,
        tree: &mut Tree,
        name: &str,
        target: Option<usize>,
    ) -> Result<(usize, Vec<(String, Value)>)> {
        let name = name.trim();
        check_store(tree, name, target)?;
        let line = save_line(name);
        self.transport.request(&[line])?;
        // The pedal answers before it has finished storing (a read straight after still shows the old
        // list; seen on the real pedal 2026-12-05), so look again for a few seconds before giving up.
        let mut changes = Vec::new();
        let mut tries = 0;
        let (landed, held) = loop {
            changes.extend(self.refresh_changes(tree, "root\\presets")?);
            // Read the preset node itself: on the real pedal `read root\app` does not report its new value
            // (seen 2026-12-05), though the node read alone does.
            let held = Some(self.read_value("root\\app\\preset")?);
            let landed = preset_names(tree).iter().position(|p| p == name);
            tries += 1;
            if (landed.is_some() && held.as_ref().and_then(Value::as_str) == Some(name))
                || tries >= STORE_POLLS
            {
                break (landed, held);
            }
            std::thread::sleep(STORE_POLL_EVERY);
        };
        // The other values (the loaded preset's blocks) come from `root\app`; its preset node is set after,
        // from the direct read above.
        changes.extend(self.refresh_changes(tree, "root\\app")?);
        if let Some(v) = held.clone() {
            if tree.get("root\\app\\preset").map(|n| &n.value) != Some(&v) {
                tree.set_value("root\\app\\preset", v.clone());
                changes.push(("root\\app\\preset".to_string(), v));
            }
        }
        let (Some(mut slot), Some(h)) = (landed, held) else {
            return Err(Error::Rejected(format!(
                "the pedal did not store {name:?}: check the pedal before trying again"
            )));
        };
        if h.as_str() != Some(name) {
            return Err(Error::Rejected(format!(
                "the pedal did not store {name:?}: check the pedal before trying again"
            )));
        }
        if let Some(t) = target.filter(|t| *t != slot) {
            self.swap_presets(tree, slot, t)?;
            slot = t;
            changes.push((
                "root\\presets".to_string(),
                tree.get("root\\presets")
                    .map(|n| n.value.clone())
                    .unwrap_or(Value::Null),
            ));
        }
        Ok((slot, changes))
    }

    /// Delete the preset in `slot`, leaving the slot empty (the pedal does not shift later presets up).
    /// The request is what VoidX sent, captured through the recording proxy on 2026-12-05:
    /// `dwrite root\presets:{"index":i,"chunk":-1,"value":"<256 hex zeros>"}`, i.e. a blank 128-byte
    /// record, echoed without the value. If the preset is the active one, another is selected first (as
    /// VoidX does). The list is read back, looking again for a few seconds, and the slot must be empty.
    pub fn delete_preset(&mut self, tree: &mut Tree, slot: usize) -> Result<Vec<(String, Value)>> {
        let list = preset_names(tree);
        if list.get(slot).is_none_or(String::is_empty) {
            return Err(Error::Rejected("that preset slot is already empty".into()));
        }
        if list.iter().filter(|p| !p.is_empty()).count() < 2 {
            return Err(Error::Rejected("the last preset cannot be deleted".into()));
        }
        let mut changes = Vec::new();
        let active = tree
            .get("root\\app\\preset")
            .and_then(|n| n.value.as_str().map(String::from));
        if active.as_deref() == Some(list[slot].as_str()) {
            let other = list
                .iter()
                .enumerate()
                .find(|(i, p)| *i != slot && !p.is_empty())
                .map(|(_, p)| p.clone())
                .ok_or_else(|| Error::Rejected("the last preset cannot be deleted".into()))?;
            changes.extend(self.select_preset(tree, &other)?);
        }
        self.transport.request(&[delete_line(slot)])?;
        let mut tries = 0;
        loop {
            changes.extend(self.refresh_changes(tree, "root\\presets")?);
            tries += 1;
            if preset_names(tree).get(slot).is_some_and(String::is_empty) {
                return Ok(changes);
            }
            if tries >= STORE_POLLS {
                return Err(Error::Rejected(
                    "the pedal did not delete that preset: check the pedal before trying again"
                        .into(),
                ));
            }
            std::thread::sleep(STORE_POLL_EVERY);
        }
    }
}
