use crate::error::{Error, Result};
use crate::frame::{lenient_json, split_lines, split_path_json};
use crate::node::Tree;
use serde_json::Value;

/// One request/response exchange. Implementations: serial, simulator (BLE/TCP later).
pub trait Transport {
    /// Send `lines` as one frame and return the response frame's text (NUL removed).
    fn request(&mut self, lines: &[String]) -> Result<String>;
}

impl<T: Transport + ?Sized> Transport for Box<T> {
    fn request(&mut self, lines: &[String]) -> Result<String> {
        (**self).request(lines)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct DeviceInfo {
    pub name: String,
    pub version: String,
    pub id: String,
}

/// Paths go straight into a request line, so they must not contain line breaks or NUL
/// (which would start a second command or end the frame early).
fn check_path(path: &str) -> Result<()> {
    if path.contains(['\r', '\n', '\0']) {
        return Err(Error::Rejected("path contains control characters".into()));
    }
    Ok(())
}

/// One link of a controller: which of its three links, the CC it answers to, the parameter and its range in percent.
#[derive(Debug, Clone, PartialEq)]
pub struct ControllerLink {
    pub slot: u8,
    pub cc: u8,
    pub target: String,
    pub min: f64,
    pub max: f64,
}

pub const WIFI_SSID: &str = "root\\sys\\wifi\\ssid";
pub const WIFI_PASSWORD: &str = "root\\sys\\wifi\\password";
pub const WIFI_STATE: &str = "root\\sys\\wifi\\state";

/// Check a network name and password before they are sent: an SSID is 1 to 32 bytes, a WPA
/// passphrase 8 to 63 characters (empty means an open network); no control characters in either
/// (they would break the request line). The error never repeats the values.
pub fn validate_wifi(ssid: &str, password: &str) -> Result<()> {
    let bad = |s: &str| s.chars().any(char::is_control);
    if ssid.is_empty() || ssid.len() > 32 {
        return Err(Error::Rejected(
            "the network name must be 1 to 32 characters".into(),
        ));
    }
    if !password.is_empty() && !(8..=63).contains(&password.chars().count()) {
        return Err(Error::Rejected(
            "the password must be 8 to 63 characters (or empty for an open network)".into(),
        ));
    }
    if bad(ssid) || bad(password) {
        return Err(Error::Rejected(
            "the network name and password cannot contain control characters".into(),
        ));
    }
    Ok(())
}

/// How long `store_preset` waits for the pedal to finish storing: this many looks, this far apart.
const STORE_POLLS: u32 = 20;
const STORE_POLL_EVERY: std::time::Duration = std::time::Duration::from_millis(250);

/// The request that deletes a preset slot, in VoidX's key order (`index`, `chunk`, `value`): a `dwrite`
/// of 128 zero bytes (256 hex digits) to the slot's record.
fn delete_line(slot: usize) -> String {
    format!(
        "dwrite root\\presets:{{\"index\":{slot},\"chunk\":-1,\"value\":\"{}\"}}",
        "0".repeat(256)
    )
}

/// The checks before a preset is stored (shared by save as and New, so nothing is changed on the pedal if
/// the name or the slot is wrong).
fn check_store(tree: &Tree, name: &str, target: Option<usize>) -> Result<()> {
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
fn save_line(name: &str) -> String {
    format!(
        "write root\\app\\preset:{{\"value\":{},\"save\":\"save\"}}",
        Value::from(name)
    )
}

/// The names in `root\presets` by slot, an empty string for an empty slot.
pub fn preset_names(tree: &Tree) -> Vec<String> {
    tree.get("root\\presets")
        .and_then(|n| n.value.as_array())
        .map(|a| {
            a.iter()
                .map(|v| v.as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default()
}

/// A MIDI message for the pedal's input. Channels are 1 to 16 as musicians count them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MidiMessage {
    ProgramChange {
        channel: u8,
        program: u8,
    },
    ControlChange {
        channel: u8,
        controller: u8,
        value: u8,
    },
}

impl MidiMessage {
    fn parts(self) -> Result<(u8, u8, u8)> {
        let bad = |what: &str| Err(Error::Rejected(format!("MIDI {what}")));
        let (channel, status, d1, d2) = match self {
            Self::ProgramChange { channel, program } => (channel, 0xC0, program, 0),
            Self::ControlChange {
                channel,
                controller,
                value,
            } => (channel, 0xB0, controller, value),
        };
        if !(1..=16).contains(&channel) {
            return bad("channel must be 1 to 16");
        }
        if d1 > 127 || d2 > 127 {
            return bad("numbers and values must be 0 to 127");
        }
        Ok((status | (channel - 1), d1, d2))
    }
}

pub struct Client<T: Transport> {
    transport: T,
}

impl<T: Transport> Client<T> {
    pub fn new(transport: T) -> Self {
        Self { transport }
    }

    pub fn into_inner(self) -> T {
        self.transport
    }

    /// Read a single node value.
    pub fn read_value(&mut self, path: &str) -> Result<Value> {
        check_path(path)?;
        let resp = self.transport.request(&[format!("read {path}")])?;
        for line in split_lines(&resp) {
            let (p, json) = split_path_json(line);
            if p == path {
                let v: Value = lenient_json(json.unwrap_or("null"))?;
                return Ok(v.get("value").cloned().unwrap_or(Value::Null));
            }
        }
        Err(Error::NotFound(path.to_string()))
    }

    pub fn info(&mut self) -> Result<DeviceInfo> {
        let text = |v: Value| v.as_str().unwrap_or("").to_string();
        Ok(DeviceInfo {
            name: text(self.read_value("root\\sys\\_name")?),
            version: text(self.read_value("root\\sys\\_ver")?),
            id: text(self.read_value("root\\sys\\_id")?),
        })
    }

    /// Fetch a node and all descendants with metadata.
    pub fn browse(&mut self, path: &str) -> Result<Tree> {
        check_path(path)?;
        Tree::from_browse(&self.transport.request(&[format!("browse {path}")])?)
    }

    /// Refresh values of `path` and below in an existing tree; returns number of changes.
    pub fn refresh(&mut self, tree: &mut Tree, path: &str) -> Result<usize> {
        Ok(self.refresh_changes(tree, path)?.len())
    }

    /// Like [`Client::refresh`] but returns every changed `(path, new value)`.
    pub fn refresh_changes(&mut self, tree: &mut Tree, path: &str) -> Result<Vec<(String, Value)>> {
        check_path(path)?;
        let resp = self.transport.request(&[format!("read {path}")])?;
        tree.apply_values_changes(&resp)
    }

    /// Validate against `tree` (see [`Tree::validate_write`]), write, record the value the
    /// device reports in `tree`, and return it. Nothing is sent if validation fails.
    /// This is the only write entry point the app and CLI use.
    pub fn write_checked(&mut self, tree: &mut Tree, path: &str, value: &Value) -> Result<Value> {
        let v = tree.validate_write(path, value)?;
        let reported = self.write(path, &v)?;
        tree.set_value(path, reported.clone());
        Ok(reported)
    }

    /// Select a preset by name (`write root\app\preset`). The device then changes many
    /// values, so everything under `root\app` (router included) is re-read; returns the changes.
    pub fn select_preset(&mut self, tree: &mut Tree, name: &str) -> Result<Vec<(String, Value)>> {
        tree.validate_preset_select(name)?;
        self.write("root\\app\\preset", &Value::from(name))?;
        self.refresh_changes(tree, "root\\app")
    }

    /// Choose a NAM/IR/drive model by name (`write <plist path>:{"value":"<name>"}`).
    /// UNCONFIRMED for models; modelled on the preset plist. Callers keep it simulator-only.
    pub fn select_model(
        &mut self,
        tree: &mut Tree,
        path: &str,
        name: &str,
    ) -> Result<Vec<(String, Value)>> {
        let name = tree.validate_model_select(path, name)?;
        let reported = self.write(path, &Value::from(name))?;
        tree.set_value(path, reported.clone());
        Ok(vec![(path.to_string(), reported)])
    }

    /// Write a whole new chain (`write root\app\router`) after validating it.
    pub fn set_chain(&mut self, tree: &mut Tree, value: &Value) -> Result<Vec<(String, Value)>> {
        let v = tree.validate_router_write(value)?;
        self.write(crate::chain::ROUTER, &v)?;
        self.confirm_chain(tree)
    }

    /// A write's echo is NOT proof the pedal kept it: the firmware enforces the `fixed` slots
    /// and reverts a router write that moves one while still echoing it as accepted. So read
    /// the router back and record what the device actually holds. The returned change carries
    /// that value; callers compare it with what they asked for.
    pub fn confirm_chain(&mut self, tree: &mut Tree) -> Result<Vec<(String, Value)>> {
        let held = self.read_value(crate::chain::ROUTER)?;
        tree.set_value(crate::chain::ROUTER, held.clone());
        Ok(vec![(crate::chain::ROUTER.to_string(), held)])
    }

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
        let list: Vec<String> = tree
            .get(crate::irfile::IR_LIST)
            .and_then(|n| n.value.as_array())
            .map(|a| {
                a.iter()
                    .map(|v| v.as_str().unwrap_or("").to_string())
                    .collect()
            })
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

    /// Send a MIDI message to the pedal's input and read back what it did. UNCONFIRMED GUESS: the real
    /// pedal takes MIDI on its own input (USB/BLE MIDI, DIN), not through the node protocol; here the
    /// simulator answers `midi root:{"status":s,"data1":a,"data2":b}` with a one-line result. Callers
    /// must refuse it for real hardware. Returns the pedal's note and every value that changed.
    pub fn send_midi(
        &mut self,
        tree: &mut Tree,
        msg: MidiMessage,
    ) -> Result<(String, Vec<(String, Value)>)> {
        let (status, d1, d2) = msg.parts()?;
        let line = format!(
            "midi root:{}",
            serde_json::json!({"status": status, "data1": d1, "data2": d2})
        );
        let resp = self.transport.request(&[line])?;
        let mut note = None;
        for l in split_lines(&resp) {
            let (p, json) = split_path_json(l);
            if p == "root\\midi" {
                let v: Value = lenient_json(json.unwrap_or("null"))?;
                note = v.get("value").and_then(Value::as_str).map(String::from);
            }
        }
        let note = note.ok_or_else(|| Error::Protocol("unrecognised midi reply".into()))?;
        let mut changes = self.refresh_changes(tree, "root\\app")?;
        changes.extend(self.refresh_changes(tree, "root\\settings\\tuner")?);
        Ok((note, changes))
    }

    /// Assign a parameter to a controller (Live knob) by writing its first link and clearing the
    /// others; `target` of "" clears it. UNCONFIRMED GUESS: where the pedal keeps F1-F4
    /// assignments is not captured. Simulator only; callers must refuse it for real hardware.
    pub fn assign_knob(
        &mut self,
        tree: &mut Tree,
        ctl: &str,
        target: &str,
    ) -> Result<Vec<(String, Value)>> {
        let is_ctl = ctl
            .rsplit('\\')
            .next()
            .is_some_and(|l| l.starts_with("ctl"))
            && tree.get(ctl).is_some()
            && tree.get(&format!("{ctl}\\lnk1")).is_some();
        if !is_ctl {
            return Err(Error::Rejected(format!("{ctl}: not a controller")));
        }
        if !target.is_empty() {
            let ok = tree.get(target).is_some_and(|n| {
                matches!(n.kind, crate::node::Kind::Float { .. })
                    && !n.is_read_only()
                    && !crate::node::is_protected_path(target)
                    && target.starts_with("root\\app\\")
            });
            if !ok {
                return Err(Error::Rejected(format!(
                    "{target}: not a parameter that can be assigned"
                )));
            }
        }
        let mut out = Vec::new();
        for (k, v) in [("lnk1", target), ("lnk2", ""), ("lnk3", "")] {
            let path = format!("{ctl}\\{k}");
            if tree.get(&path).is_none() {
                continue;
            }
            let held = self.write(&path, &Value::from(v))?;
            if held.as_str() != Some(v) {
                return Err(Error::Rejected(format!("the pedal did not keep {path}")));
            }
            if tree.get(&path).map(|n| &n.value) != Some(&held) {
                tree.set_value(&path, held.clone());
                out.push((path, held));
            }
        }
        Ok(out)
    }

    /// Point a MIDI CC at a parameter through one of the pedal's controllers: its source becomes MIDI CC, its
    /// address `link.cc` (32-127) and link `link.slot` (1-3) gets `link.target` and the range `min..max` percent.
    /// A `target` of "" only clears that link. A controller has ONE address, so a different CC is refused while its
    /// other links are in use. UNCONFIRMED: the tree shows these nodes (`src`, `opt1_address`, `lnkN\\lnk`, `min`,
    /// `max`) but no write to them was tried on the pedal. Simulator only; callers must refuse it for real hardware.
    pub fn assign_controller(
        &mut self,
        tree: &mut Tree,
        ctl: &str,
        link: &ControllerLink,
    ) -> Result<Vec<(String, Value)>> {
        use crate::node::Kind;
        let bad = |why: String| Err(Error::Rejected(why));
        let is_ctl = ctl.rsplit('\\').next().is_some_and(|l| {
            l.strip_prefix("ctl")
                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        }) && tree.get(&format!("{ctl}\\src")).is_some()
            && tree.get(&format!("{ctl}\\opt1_address")).is_some();
        if !is_ctl {
            return bad(format!("{ctl}: not a controller"));
        }
        // A controller whose source is not one of its two options was never set up (it reports leftover memory): set
        // it up in VoidX first rather than write over unknown state.
        let src_ok = tree.get(&format!("{ctl}\\src")).is_some_and(|n| {
            matches!(&n.kind, Kind::Enum { options, .. }
                if n.value.as_str().is_some_and(|v| options.iter().any(|o| o == v)))
        });
        if !src_ok {
            return bad(format!(
                "{ctl} has not been set up (its source is not valid): set it up in VoidX first"
            ));
        }
        let ControllerLink {
            slot,
            cc,
            target,
            min,
            max,
        } = link;
        let lnk = format!("{ctl}\\lnk{slot}\\lnk");
        if !(1..=3).contains(slot) || tree.get(&lnk).is_none() {
            return bad(format!("{ctl}: no link {slot}"));
        }
        if !target.is_empty() {
            if !(32..=127).contains(cc) {
                return bad("a controller listens to CC 32 to 127".into());
            }
            if ![min, max]
                .iter()
                .all(|x| x.is_finite() && (0.0..=100.0).contains(*x))
            {
                return bad("a link's range goes from 0 to 100 percent".into());
            }
            let ok = tree.get(target).is_some_and(|n| {
                // a float, or an ON/OFF switch (the pedal itself links a gate's on_off)
                (matches!(n.kind, Kind::Float { .. })
                    || matches!(&n.kind, Kind::Enum { options, .. }
                        if options.iter().any(|o| o == "ON") && options.iter().any(|o| o == "OFF")))
                    && !n.is_read_only()
                    && !crate::node::is_protected_path(target)
                    && !crate::policy::is_controller_path(target)
                    && target.starts_with("root\\app\\")
            });
            if !ok {
                return bad(format!("{target}: not a parameter that can be assigned"));
            }
            let listens = tree
                .get(&format!("{ctl}\\opt1_address"))
                .and_then(|n| n.value.as_f64())
                .map(f64::round);
            let busy = (1..=3u8).filter(|k| k != slot).any(|k| {
                tree.get(&format!("{ctl}\\lnk{k}\\lnk"))
                    .is_some_and(|n| n.value.as_str().is_some_and(|v| tree.get(v).is_some()))
            });
            if busy && listens != Some(f64::from(*cc)) {
                return bad(format!(
                    "{ctl} already answers to another CC for its other links; clear them first"
                ));
            }
        }
        let mut writes: Vec<(String, Value)> = Vec::new();
        if !target.is_empty() {
            writes.push((format!("{ctl}\\src"), Value::from("MIDI CC")));
            writes.push((format!("{ctl}\\opt1_address"), Value::from(*cc)));
        }
        writes.push((lnk, Value::from(target.as_str())));
        if !target.is_empty() {
            writes.push((format!("{ctl}\\lnk{slot}\\min"), Value::from(*min)));
            writes.push((format!("{ctl}\\lnk{slot}\\max"), Value::from(*max)));
        }
        let mut out = Vec::new();
        for (path, want) in writes {
            let held = self.write(&path, &want)?;
            let same = match (held.as_f64(), want.as_f64()) {
                (Some(a), Some(b)) => (a - b).abs() < 1e-6,
                _ => held == want,
            };
            if !same {
                return Err(Error::Rejected(format!("the pedal did not keep {path}")));
            }
            if tree.get(&path).map(|n| &n.value) != Some(&held) {
                tree.set_value(&path, held.clone());
                out.push((path, held));
            }
        }
        Ok(out)
    }

    /// Give the pedal a Wi-Fi network to join: name first, then password. The values are
    /// validated, sent, and never stored, returned or logged. Callers must keep this behind
    /// the hardware write gate (it is simulator-only until confirmed on the pedal).
    pub fn join_wifi(&mut self, ssid: &str, password: &str) -> Result<()> {
        validate_wifi(ssid, password)?;
        self.write(WIFI_SSID, &Value::from(ssid))?;
        self.write(WIFI_PASSWORD, &Value::from(password))?;
        Ok(())
    }

    /// The pedal's Wi-Fi state text (`DISCONNECTED` in the capture; other values unconfirmed).
    pub fn wifi_state(&mut self) -> Result<String> {
        Ok(self
            .read_value(WIFI_STATE)?
            .as_str()
            .unwrap_or("")
            .to_string())
    }

    /// Write a value without validation; returns the value the device reports afterwards.
    /// Prefer [`Client::write_checked`].
    pub fn write(&mut self, path: &str, value: &Value) -> Result<Value> {
        check_path(path)?;
        let line = format!("write {path}:{}", serde_json::json!({ "value": value }));
        let resp = self.transport.request(&[line])?;
        for l in split_lines(&resp) {
            let (p, json) = split_path_json(l);
            if p == path {
                let v: Value = lenient_json(json.unwrap_or("null"))?;
                if let Some(e) = v.get("error") {
                    return Err(Error::Protocol(format!("device error for {path}: {e}")));
                }
                return Ok(v.get("value").cloned().unwrap_or(Value::Null));
            }
        }
        Err(Error::NotFound(path.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SimDevice;

    #[test]
    fn wifi_values_are_checked_before_anything_is_sent() {
        assert!(validate_wifi("Home", "correct horse").is_ok());
        assert!(validate_wifi("Open cafe", "").is_ok());
        for (s, p) in [
            ("", "longenough"),
            (&"x".repeat(33), "longenough"),
            ("Home", "short"),
            ("Home", &"x".repeat(64)),
            ("Ho\nme", "longenough"),
            ("Home", "pass\r\nword1"),
        ] {
            let e = validate_wifi(s, p).unwrap_err().to_string();
            assert!(!e.contains("longenough") && !e.contains("short"), "{e}");
        }
    }

    #[test]
    fn joining_wifi_in_the_simulator_changes_the_state_and_reports_no_values() {
        let mut c = Client::new(
            SimDevice::from_browse(include_str!("../../../tests/fixtures/pro_tree.txt")).unwrap(),
        );
        assert_eq!(c.wifi_state().unwrap(), "DISCONNECTED");
        c.join_wifi("Home", "correct horse").unwrap();
        assert_eq!(c.wifi_state().unwrap(), "CONNECTED");
        assert!(c.join_wifi("Home", "x").is_err());
        let sent = c.into_inner().frames_handled;
        let mut c = Client::new(
            SimDevice::from_browse(include_str!("../../../tests/fixtures/pro_tree.txt")).unwrap(),
        );
        let _ = c.join_wifi("", "");
        assert_eq!(
            c.into_inner().frames_handled,
            0,
            "a rejected join sends nothing ({sent})"
        );
    }

    #[test]
    fn paths_with_control_characters_never_reach_the_transport() {
        let fx = include_str!("../../../tests/fixtures/pro_tree.txt");
        let mut c = Client::new(SimDevice::from_browse(fx).unwrap());
        for p in ["root\r\nwrite root\\sys\\key", "root\0", "a\nb"] {
            assert!(matches!(c.read_value(p), Err(Error::Rejected(_))));
            assert!(matches!(c.browse(p), Err(Error::Rejected(_))));
            assert!(matches!(c.write(p, &Value::Null), Err(Error::Rejected(_))));
        }
        assert_eq!(c.into_inner().frames_handled, 0);
    }

    /// Replies with fixed text whatever it is asked.
    struct Canned(String);
    impl Transport for Canned {
        fn request(&mut self, _lines: &[String]) -> Result<String> {
            Ok(self.0.clone())
        }
    }
    const FX: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

    #[test]
    fn missing_or_error_replies_are_reported() {
        let mut c = Client::new(Canned(String::new()));
        assert!(matches!(c.read_value("root\\x"), Err(Error::NotFound(_))));
        assert!(matches!(
            c.write("root\\x", &Value::Null),
            Err(Error::NotFound(_))
        ));
        let mut c = Client::new(Canned("root\\x:{\"error\":\"nope\"}".into()));
        assert!(matches!(
            c.write("root\\x", &Value::Null),
            Err(Error::Protocol(_))
        ));
    }

    #[test]
    fn saving_needs_a_selected_preset_that_the_pedal_still_reports() {
        let mut tree = Tree::from_browse(FX).unwrap();
        let mut c = Client::new(Canned("root\\app\\preset:{\"value\":\"Other\"}".into()));
        let err = c.save_preset(&tree).unwrap_err().to_string();
        assert!(err.contains("check the pedal"), "{err}");
        tree.set_value("root\\app\\preset", Value::String(String::new()));
        assert!(matches!(c.save_preset(&tree), Err(Error::Rejected(_))));
    }

    #[test]
    fn move_preset_validates_the_range() {
        let mut tree = Tree::from_browse(FX).unwrap();
        let mut c = Client::new(Canned(String::new()));
        assert!(matches!(
            c.move_preset(&mut tree, 0, 10_000),
            Err(Error::Rejected(_))
        ));
    }

    #[test]
    fn a_move_is_read_back_from_the_list_because_the_pedal_only_echoes_it() {
        let (mut c, mut t) = sim_client();
        let before = names(&t);
        c.move_preset(&mut t, 3, 4).unwrap();
        let mut want = before.clone();
        let x = want.remove(3);
        want.insert(4, x);
        assert_eq!(names(&t), want);
        c.move_preset(&mut t, 4, 3).unwrap();
        assert_eq!(names(&t), before);
    }

    fn sim_client() -> (Client<SimDevice>, Tree) {
        let mut c = Client::new(
            SimDevice::from_browse(include_str!("../../../tests/fixtures/pro_tree.txt")).unwrap(),
        );
        let t = c.browse("root").unwrap();
        (c, t)
    }

    #[test]
    fn store_preset_validates_before_sending() {
        let (mut c, mut t) = sim_client();
        let before = c.transport.frames_handled;
        for n in [
            "",
            "  ",
            &"x".repeat(33),
            "a\nb",
            "Ambient Clean - CR",
            "ambient clean - cr",
        ] {
            assert!(c.store_preset(&mut t, n, None).is_err(), "{n:?}");
        }
        // a chosen slot must exist and be empty
        for slot in [0, 35, 9999] {
            assert!(c.store_preset(&mut t, "Ok", Some(slot)).is_err(), "{slot}");
        }
        assert_eq!(c.transport.frames_handled, before);
    }

    fn names(t: &Tree) -> Vec<String> {
        preset_names(t)
    }

    #[test]
    fn a_new_preset_goes_to_the_chosen_empty_slot_or_the_first_one() {
        let (mut c, mut t) = sim_client();
        let first = names(&t).iter().position(String::is_empty).unwrap();
        // save as keeps the working edits and makes the new preset the active one
        c.write_checked(&mut t, "root\\app\\gate\\on_off", &Value::from("ON"))
            .unwrap();
        let before = names(&t);
        let (s1, _) = c.store_preset(&mut t, " Mine ", None).unwrap();
        assert_eq!(s1, first);
        assert_eq!(names(&t)[first], "Mine");
        assert_eq!(t.get("root\\app\\preset").unwrap().value, "Mine");
        assert_eq!(t.get("root\\app\\gate\\on_off").unwrap().value, "ON");
        // a chosen empty slot further along: only that slot and the first empty one are touched
        let (s2, _) = c.store_preset(&mut t, "Far", Some(first + 5)).unwrap();
        assert_eq!(s2, first + 5);
        let now = names(&t);
        assert_eq!(now[first + 5], "Far");
        assert_eq!(now[first], "Mine");
        assert_eq!(now[first + 1], "");
        for (i, n) in now.iter().enumerate() {
            if i != first && i != first + 5 {
                assert_eq!(n, &before[i], "slot {i}");
            }
        }
        assert_eq!(t.get("root\\app\\preset").unwrap().value, "Far");
        // what was stored comes back when the preset is selected again
        c.select_preset(&mut t, "Mine").unwrap();
        c.select_preset(&mut t, "Far").unwrap();
        assert_eq!(t.get("root\\app\\gate\\on_off").unwrap().value, "ON");
        // a name that is taken is refused
        assert!(c.store_preset(&mut t, "mine", None).is_err());
    }

    #[test]
    fn deleting_a_preset_empties_its_slot_and_keeps_the_rest() {
        let (mut c, mut t) = sim_client();
        let before = names(&t);
        let ch = c.delete_preset(&mut t, 2).unwrap();
        assert!(ch.iter().any(|(p, _)| p == "root\\presets"));
        let after = names(&t);
        assert_eq!(after[2], "");
        for (i, n) in after.iter().enumerate() {
            if i != 2 {
                assert_eq!(n, &before[i]);
            }
        }
        // an empty slot, an out-of-range slot and the last preset are refused before anything is sent
        let sent = c.transport.frames_handled;
        assert!(c.delete_preset(&mut t, 2).is_err());
        assert!(c.delete_preset(&mut t, 9999).is_err());
        assert_eq!(c.transport.frames_handled, sent);
        let keep = names(&t).iter().position(|p| !p.is_empty()).unwrap();
        for (i, n) in names(&t).iter().enumerate() {
            if i != keep && !n.is_empty() {
                c.delete_preset(&mut t, i).unwrap();
            }
        }
        let e = c.delete_preset(&mut t, keep).unwrap_err().to_string();
        assert!(e.contains("last preset"), "{e}");
    }

    #[test]
    fn a_blank_chain_empties_the_free_slots_and_resets_what_is_left_to_defaults() {
        let (mut c, mut t) = sim_client();
        // make a mess first: turn a kept block on and move a knob off its default
        let before = crate::chain::Chain::from_tree(&t).unwrap();
        let kept: Vec<&String> = before
            .slots
            .iter()
            .zip(&before.fixed)
            .filter(|(s, f)| **f && !s.is_empty())
            .map(|(s, _)| s)
            .collect();
        assert!(!kept.is_empty());
        let on = format!("{}\\on_off", kept[0]);
        c.write_checked(&mut t, &on, &Value::from("ON")).unwrap();
        let ch = c.blank_chain(&mut t).unwrap();
        assert!(!ch.is_empty());
        let after = crate::chain::Chain::from_tree(&t).unwrap();
        for (i, slot) in after.slots.iter().enumerate() {
            if !after.fixed[i] {
                assert!(slot.is_empty(), "slot {i} still holds {slot}");
            } else {
                assert_eq!(slot, &before.slots[i], "a fixed slot moved");
            }
        }
        assert_eq!(t.get(&on).unwrap().value, "OFF");
        // every parameter of what is left is at its default
        for b in after.slots.iter().filter(|s| !s.is_empty()) {
            for n in t.subtree(b) {
                match &n.kind {
                    crate::node::Kind::Float { def, .. } => {
                        assert!((n.value.as_f64().unwrap() - def).abs() < 1e-9, "{}", n.path)
                    }
                    crate::node::Kind::Enum { def: Some(d), .. } => {
                        assert_eq!(n.value.as_str(), Some(d.as_str()), "{}", n.path)
                    }
                    _ => {}
                }
            }
        }
        // already blank: nothing more to write
        assert!(c.blank_chain(&mut t).unwrap().is_empty());
    }

    #[test]
    fn a_new_preset_is_blank_and_nothing_is_touched_if_the_name_or_slot_is_wrong() {
        let (mut c, mut t) = sim_client();
        let chain_before = t.get("root\\app\\router").unwrap().value.clone();
        let sent = c.transport.frames_handled;
        assert!(c.new_preset(&mut t, "", None).is_err());
        assert!(c
            .new_preset(&mut t, "standard clean stereo - cr", None)
            .is_err());
        assert!(c.new_preset(&mut t, "X", Some(0)).is_err());
        assert_eq!(c.transport.frames_handled, sent);
        assert_eq!(t.get("root\\app\\router").unwrap().value, chain_before);
        let (slot, _) = c.new_preset(&mut t, "Fresh", None).unwrap();
        assert_eq!(names(&t)[slot], "Fresh");
        assert_eq!(t.get("root\\app\\preset").unwrap().value, "Fresh");
        let ch = crate::chain::Chain::from_tree(&t).unwrap();
        assert!(ch
            .slots
            .iter()
            .zip(&ch.fixed)
            .all(|(s, f)| *f || s.is_empty()));
        // the other presets still have their own sound
        c.select_preset(&mut t, "Arena Rock Stereo - CR").unwrap();
        let other = crate::chain::Chain::from_tree(&t).unwrap();
        assert!(other
            .slots
            .iter()
            .any(|s| !s.is_empty() && !ch.slots.contains(s)));
    }

    #[test]
    fn the_delete_request_is_the_captured_blank_record_in_vodix_key_order() {
        let l = delete_line(36);
        assert!(
            l.starts_with(r#"dwrite root\presets:{"index":36,"chunk":-1,"value":""#),
            "{l}"
        );
        assert!(l.ends_with(r#""}"#));
        let zeros = l
            .split(r#""value":""#)
            .nth(1)
            .unwrap()
            .trim_end_matches(r#""}"#);
        assert_eq!(zeros.len(), 256);
        assert!(zeros.bytes().all(|b| b == b'0'));
    }

    #[test]
    fn deleting_the_active_preset_selects_another_first() {
        let (mut c, mut t) = sim_client();
        let slot = names(&t)
            .iter()
            .position(|n| {
                Some(n.as_str()) == t.get("root\\app\\preset").and_then(|n| n.value.as_str())
            })
            .unwrap();
        c.delete_preset(&mut t, slot).unwrap();
        let held = t
            .get("root\\app\\preset")
            .unwrap()
            .value
            .as_str()
            .unwrap()
            .to_string();
        assert!(!held.is_empty() && names(&t).contains(&held));
        assert_eq!(names(&t)[slot], "");
    }

    #[test]
    fn assigning_a_knob_writes_the_link_in_the_simulator_and_validates_first() {
        let (mut c, mut t) = sim_client();
        let ctl = "root\\app\\output\\pst\\ctl1";
        let ch = c
            .assign_knob(&mut t, ctl, "root\\app\\gate\\threshold")
            .unwrap();
        assert_eq!(ch.len(), 1);
        assert_eq!(
            t.get(&format!("{ctl}\\lnk1")).unwrap().value,
            "root\\app\\gate\\threshold"
        );
        c.assign_knob(&mut t, ctl, "").unwrap();
        assert_eq!(t.get(&format!("{ctl}\\lnk1")).unwrap().value, "");
        let before = c.transport.frames_handled;
        for (k, v) in [
            ("root\\app\\gate", "root\\app\\gate\\threshold"),
            (ctl, "root\\app\\gate\\on_off"),
            (ctl, "root\\sys\\key"),
            (ctl, "root\\nope"),
        ] {
            assert!(c.assign_knob(&mut t, k, v).is_err(), "{k} {v}");
        }
        assert_eq!(c.transport.frames_handled, before);
    }

    #[test]
    fn a_controller_makes_a_cc_drive_a_parameter_and_checks_before_sending() {
        let (mut c, mut t) = sim_client();
        let ctl = "root\\app\\output\\pst\\ctl1";
        let mix = "root\\app\\reverb\\mix"; // 0..1
        let l = |slot, cc, target: &str, min, max| ControllerLink {
            slot,
            cc,
            target: target.into(),
            min,
            max,
        };
        c.assign_controller(&mut t, ctl, &l(1, 40, mix, 0.0, 100.0))
            .unwrap();
        assert_eq!(
            t.get(&format!("{ctl}\\opt1_address"))
                .unwrap()
                .value
                .as_f64(),
            Some(40.0)
        );
        assert_eq!(t.get(&format!("{ctl}\\lnk1\\lnk")).unwrap().value, mix);
        let send = |c: &mut Client<SimDevice>, t: &mut Tree, cc, v| {
            c.send_midi(
                t,
                MidiMessage::ControlChange {
                    channel: 1,
                    controller: cc,
                    value: v,
                },
            )
            .unwrap()
            .0
        };
        assert!(send(&mut c, &mut t, 40, 127).contains(mix));
        assert_eq!(t.get(mix).unwrap().value.as_f64(), Some(1.0));
        // a second link on the same controller, limited to 20-60 percent of the delay feedback range
        c.assign_controller(&mut t, ctl, &l(2, 40, "root\\app\\delay\\fdbk", 20.0, 60.0))
            .unwrap();
        send(&mut c, &mut t, 40, 127);
        assert_eq!(
            t.get("root\\app\\delay\\fdbk").unwrap().value.as_f64(),
            Some(60.0)
        );
        send(&mut c, &mut t, 40, 0);
        assert_eq!(
            t.get("root\\app\\delay\\fdbk").unwrap().value.as_f64(),
            Some(20.0)
        );
        assert_eq!(t.get(mix).unwrap().value.as_f64(), Some(0.0));
        // a link to an ON/OFF switch turns it on above halfway
        c.assign_controller(
            &mut t,
            ctl,
            &l(3, 40, "root\\app\\gate\\on_off", 0.0, 100.0),
        )
        .unwrap();
        send(&mut c, &mut t, 40, 127);
        assert_eq!(t.get("root\\app\\gate\\on_off").unwrap().value, "ON");
        send(&mut c, &mut t, 40, 0);
        assert_eq!(t.get("root\\app\\gate\\on_off").unwrap().value, "OFF");
        c.assign_controller(&mut t, ctl, &l(3, 40, "", 0.0, 100.0))
            .unwrap();
        // another number while the other link is in use is refused; a CC no controller hears is ignored
        assert!(c
            .assign_controller(&mut t, ctl, &l(2, 41, mix, 0.0, 100.0))
            .is_err());
        assert!(send(&mut c, &mut t, 99, 127).starts_with("ignored"));
        // a stored 39.6 is CC 40: it answers to 40 and does not count as another number
        t.set_value(
            &format!("{ctl}\\opt1_address"),
            serde_json::json!(39.600002),
        );
        assert!(send(&mut c, &mut t, 40, 127).contains(mix));
        // clearing leaves the controller's address and the other link alone
        c.assign_controller(&mut t, ctl, &l(2, 40, "", 0.0, 100.0))
            .unwrap();
        assert_eq!(t.get(&format!("{ctl}\\lnk2\\lnk")).unwrap().value, "");
        assert_eq!(t.get(&format!("{ctl}\\lnk1\\lnk")).unwrap().value, mix);
        let before = c.transport.frames_handled;
        for (k, x) in [
            ("root\\app\\reverb", l(1, 40, mix, 0.0, 100.0)),
            (ctl, l(0, 40, mix, 0.0, 100.0)),
            (ctl, l(4, 40, mix, 0.0, 100.0)),
            (ctl, l(1, 31, mix, 0.0, 100.0)),
            (ctl, l(1, 40, mix, 0.0, 101.0)),
            (ctl, l(1, 40, mix, f64::NAN, 100.0)),
            (ctl, l(1, 40, "root\\sys\\key", 0.0, 100.0)),
            (ctl, l(1, 40, "root\\app\\reverb\\mode", 0.0, 100.0)), // an enum that is not ON/OFF
            (ctl, l(1, 40, &format!("{ctl}\\lnk1\\min"), 0.0, 100.0)),
            ("root\\settings\\misc\\ctl4", l(1, 40, mix, 0.0, 100.0)),
        ] {
            assert!(c.assign_controller(&mut t, k, &x).is_err(), "{k} {x:?}");
        }
        assert_eq!(c.transport.frames_handled, before);
    }

    #[test]
    fn midi_messages_are_checked_then_act_like_the_pedal_would() {
        let (mut c, mut t) = sim_client();
        let before = c.transport.frames_handled;
        for m in [
            MidiMessage::ProgramChange {
                channel: 0,
                program: 1,
            },
            MidiMessage::ProgramChange {
                channel: 17,
                program: 1,
            },
            MidiMessage::ProgramChange {
                channel: 1,
                program: 128,
            },
            MidiMessage::ControlChange {
                channel: 1,
                controller: 128,
                value: 0,
            },
            MidiMessage::ControlChange {
                channel: 1,
                controller: 1,
                value: 200,
            },
        ] {
            assert!(c.send_midi(&mut t, m).is_err(), "{m:?}");
        }
        assert_eq!(c.transport.frames_handled, before);
        // PC 1 answers on channel 1 (address 0): the second preset
        let (note, ch) = c
            .send_midi(
                &mut t,
                MidiMessage::ProgramChange {
                    channel: 1,
                    program: 1,
                },
            )
            .unwrap();
        assert!(note.starts_with("switched to preset"), "{note}");
        assert!(ch.iter().any(|(p, _)| p == "root\\app\\preset"));
        // another channel is ignored, and says which one the pedal hears
        let (note, ch) = c
            .send_midi(
                &mut t,
                MidiMessage::ProgramChange {
                    channel: 2,
                    program: 2,
                },
            )
            .unwrap();
        assert!(note.contains("channel 1"), "{note}");
        assert!(ch.is_empty());
        // CC 9 is the noise gate on/off
        c.send_midi(
            &mut t,
            MidiMessage::ControlChange {
                channel: 1,
                controller: 9,
                value: 127,
            },
        )
        .unwrap();
        assert_eq!(t.get("root\\app\\gate\\on_off").unwrap().value, "ON");
        c.send_midi(
            &mut t,
            MidiMessage::ControlChange {
                channel: 1,
                controller: 9,
                value: 0,
            },
        )
        .unwrap();
        assert_eq!(t.get("root\\app\\gate\\on_off").unwrap().value, "OFF");
        // CC 21 steps to the next preset; an unmapped CC and an unused PC are ignored
        let cur = t.get("root\\app\\preset").unwrap().value.clone();
        c.send_midi(
            &mut t,
            MidiMessage::ControlChange {
                channel: 1,
                controller: 21,
                value: 127,
            },
        )
        .unwrap();
        assert_ne!(t.get("root\\app\\preset").unwrap().value, cur);
        let (n, _) = c
            .send_midi(
                &mut t,
                MidiMessage::ControlChange {
                    channel: 1,
                    controller: 100,
                    value: 1,
                },
            )
            .unwrap();
        assert!(n.contains("no control is mapped"), "{n}");
        let (n, _) = c
            .send_midi(
                &mut t,
                MidiMessage::ProgramChange {
                    channel: 1,
                    program: 99,
                },
            )
            .unwrap();
        assert!(n.contains("no preset answers"), "{n}");
        // the volume CC scales into the parameter's range
        c.send_midi(
            &mut t,
            MidiMessage::ControlChange {
                channel: 1,
                controller: 20,
                value: 0,
            },
        )
        .unwrap();
        let lo = t
            .get("root\\app\\output\\vol")
            .unwrap()
            .value
            .as_f64()
            .unwrap();
        c.send_midi(
            &mut t,
            MidiMessage::ControlChange {
                channel: 1,
                controller: 20,
                value: 127,
            },
        )
        .unwrap();
        assert!(
            t.get("root\\app\\output\\vol")
                .unwrap()
                .value
                .as_f64()
                .unwrap()
                > lo
        );
    }

    #[test]
    fn swapping_presets_exchanges_exactly_two_slots() {
        let (mut c, mut t) = sim_client();
        let list = |t: &Tree| {
            t.get("root\\presets")
                .unwrap()
                .value
                .as_array()
                .unwrap()
                .clone()
        };
        let before = list(&t);
        for (a, b) in [(0, 1), (1, 0), (0, 5), (7, 2)] {
            let before = list(&t);
            c.swap_presets(&mut t, a, b).unwrap();
            let mut want = before.clone();
            want.swap(a, b);
            assert_eq!(list(&t), want, "{a} <-> {b}");
        }
        c.swap_presets(&mut t, 3, 3).unwrap();
        assert!(c.swap_presets(&mut t, 0, 9999).is_err());
        assert_ne!(list(&t), before);
    }

    /// Records every request line, then answers like the simulator.
    struct Recorder {
        inner: SimDevice,
        lines: Vec<String>,
    }
    impl Transport for Recorder {
        fn request(&mut self, lines: &[String]) -> Result<String> {
            self.lines.extend(lines.iter().cloned());
            self.inner.request(lines)
        }
    }

    #[test]
    fn save_requests_put_value_before_save_like_voidx() {
        let sim =
            SimDevice::from_browse(include_str!("../../../tests/fixtures/pro_tree.txt")).unwrap();
        let mut c = Client::new(Recorder {
            inner: sim,
            lines: vec![],
        });
        let mut t = c.browse("root").unwrap();
        c.save_preset(&t).unwrap();
        c.store_preset(&mut t, "A \"quoted\" name", None).unwrap();
        let saves: Vec<&String> = c
            .transport
            .lines
            .iter()
            .filter(|l| l.contains("\"save\""))
            .collect();
        assert_eq!(saves.len(), 2, "{saves:?}");
        assert!(
            saves[0].ends_with("{\"value\":\"Standard Clean Stereo - CR\",\"save\":\"save\"}"),
            "{}",
            saves[0]
        );
        assert!(
            saves[1].ends_with("{\"value\":\"A \\\"quoted\\\" name\",\"save\":\"save\"}"),
            "{}",
            saves[1]
        );
    }

    /// A pedal that answers a save at once but only finishes storing after a few more requests.
    struct Lagging {
        inner: SimDevice,
        held: Option<(Vec<String>, usize)>,
    }
    impl Transport for Lagging {
        fn request(&mut self, lines: &[String]) -> Result<String> {
            if let Some((l, n)) = self.held.as_mut() {
                if *n == 0 {
                    let l = std::mem::take(l);
                    self.held = None;
                    self.inner.request(&l)?;
                } else {
                    *n -= 1;
                }
            }
            if lines.iter().any(|l| l.contains("\"save\"")) {
                self.held = Some((lines.to_vec(), 4));
                return Ok(lines.join("\r\n"));
            }
            self.inner.request(lines)
        }
    }

    #[test]
    fn store_preset_waits_for_a_pedal_that_is_slow_to_store() {
        let sim =
            SimDevice::from_browse(include_str!("../../../tests/fixtures/pro_tree.txt")).unwrap();
        let mut c = Client::new(Lagging {
            inner: sim,
            held: None,
        });
        let mut t = c.browse("root").unwrap();
        let (slot, _) = c.store_preset(&mut t, "Slow One", None).unwrap();
        assert_eq!(preset_names(&t)[slot], "Slow One");
        assert_eq!(t.get("root\\app\\preset").unwrap().value, "Slow One");
    }
}
