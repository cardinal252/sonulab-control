//! A simulated StompStation: speaks the real wire protocol from a captured tree.
//! Used by every automated test so no hardware is needed.

use crate::client::{Transport, WIFI_PASSWORD, WIFI_SSID, WIFI_STATE};
use crate::error::Result;
use crate::frame::{split_lines, split_path_json, LINE_SEP};
use crate::node::{Kind, Tree};
use serde_json::{json, Value};

pub struct SimDevice {
    tree: Tree,
    /// The tree as captured; preset switches reload `root\app` values from it.
    base: Tree,
    /// Number of `save` requests received (lets tests assert a save happened).
    pub saves: usize,
    /// Content of presets stored with `dstore`, by name (the others are canned variants).
    stored: std::collections::HashMap<String, Vec<(String, Value)>>,
    /// Number of frames handled (handy for asserting on traffic in tests).
    pub frames_handled: usize,
    /// What was uploaded into model slots, so a download can give it back.
    models: ModelStore,
    /// A firmware update in progress (update mode only): the size announced by `supd`, and the bytes received so far.
    firmware: Option<(usize, Vec<u8>)>,
}

impl SimDevice {
    pub fn from_browse(browse_text: &str) -> Result<Self> {
        let tree = Tree::from_browse(browse_text)?;
        Ok(Self {
            base: tree.clone(),
            saves: 0,
            stored: Default::default(),
            tree,
            frames_handled: 0,
            models: ModelStore::default(),
            firmware: None,
        })
    }

    /// The firmware image received so far by `supd`/`upd` (empty when none was started).
    pub fn firmware_received_len(&self) -> usize {
        self.firmware.as_ref().map_or(0, |(_, d)| d.len())
    }

    /// The whole firmware image, once every announced byte has arrived.
    pub fn firmware_received(&self) -> Option<Vec<u8>> {
        self.firmware
            .as_ref()
            .filter(|(size, d)| d.len() == *size)
            .map(|(_, d)| d.clone())
    }

    /// `supd SIZE` (update mode only): remember the size and answer with the chunk size, as the pedal did when captured.
    fn firmware_start(&mut self, arg: &str) -> Option<String> {
        if !crate::client::firmware_update::in_update_mode(&self.tree) {
            return None;
        }
        let size: usize = arg.trim().parse().ok()?;
        if size == 0 || size > crate::client::firmware_update::MAX_IMAGE {
            return None;
        }
        self.firmware = Some((size, Vec::new()));
        Some(crate::client::firmware_update::SEEN_CHUNK.to_string())
    }

    /// `upd HEX`: one chunk; answers with the running total of bytes received. A chunk past the announced size, a
    /// bad hex string or a chunk with no start is not answered.
    fn firmware_data(&mut self, hex: &str) -> Option<String> {
        let (size, data) = self.firmware.as_mut()?;
        let hex = hex.trim();
        if !hex.len().is_multiple_of(2) || !hex.is_ascii() {
            return None;
        }
        let mut chunk = Vec::with_capacity(hex.len() / 2);
        for i in (0..hex.len()).step_by(2) {
            chunk.push(u8::from_str_radix(&hex[i..i + 2], 16).ok()?);
        }
        if chunk.is_empty() || data.len() + chunk.len() > *size {
            return None;
        }
        data.extend(chunk);
        Some(data.len().to_string())
    }

    pub fn tree(&self) -> &Tree {
        &self.tree
    }

    /// Handle one request frame (lines joined by CRLF, NUL already removed).
    pub fn handle_frame(&mut self, request: &str) -> String {
        self.frames_handled += 1;
        let mut out: Vec<String> = Vec::new();
        for line in split_lines(request) {
            let Some((verb, rest)) = line.split_once(' ') else {
                continue;
            };
            match verb {
                "browse" => {
                    out.extend(self.tree.subtree(rest).map(|n| n.to_line()));
                }
                "read" => {
                    out.extend(
                        self.tree
                            .subtree(rest)
                            .map(|n| format!("{}:{}", n.path, json!({ "value": n.value }))),
                    );
                }
                "write" => {
                    let (path, body) = split_path_json(rest);
                    if let Some(l) = self.write(path, body) {
                        out.push(l);
                    }
                }
                "dmove" => {
                    let (path, body) = split_path_json(rest);
                    if let Some(l) = self.dmove(path, body) {
                        out.push(l);
                    }
                }
                "midi" => {
                    let (path, body) = split_path_json(rest);
                    out.extend(self.midi(path, body));
                }
                "dwrite" => {
                    let (path, body) = split_path_json(rest);
                    if let Some(l) = self.dwrite(path, body) {
                        out.push(l);
                    }
                }
                "supd" => out.extend(self.firmware_start(rest)),
                "upd" => out.extend(self.firmware_data(rest)),
                "dread" => {
                    let (path, body) = split_path_json(rest);
                    if let Some(l) = model_dread(&self.tree, &self.models, path, body) {
                        out.push(format!("dread {l}"));
                    }
                }
                _ => {}
            }
        }
        out.join(LINE_SEP)
    }

    /// Does this router value put something different in a `fixed` slot?
    fn moves_fixed_slot(&self, requested: &Value) -> bool {
        let Ok(cur) = crate::chain::Chain::from_tree(&self.tree) else {
            return false;
        };
        let flat: Vec<bool> = cur
            .fixed
            .iter()
            .enumerate()
            .flat_map(|(i, f)| if i == 0 { vec![*f] } else { vec![false, *f] })
            .collect();
        crate::chain::Chain::from_value(requested, &flat)
            .is_ok_and(|n| (0..cur.slots.len()).any(|i| cur.fixed[i] && n.slots[i] != cur.slots[i]))
    }

    fn write(&mut self, path: &str, body: Option<&str>) -> Option<String> {
        self.tree.get(path)?;
        let parsed: Option<Value> = body.and_then(|b| serde_json::from_str::<Value>(b).ok());
        let requested = parsed.as_ref().and_then(|v| v.get("value").cloned());
        // Same gates as the app and CLI; a rejected write just echoes the unchanged value.
        if path == crate::chain::ROUTER {
            if requested.as_ref().is_some_and(|r| self.moves_fixed_slot(r)) {
                // Like the real pedal: echo the request as if accepted, keep the old order.
                return Some(format!("{}:{}", path, json!({ "value": requested })));
            }
            if let Some(Ok(v)) = requested.map(|r| self.tree.validate_router_write(&r)) {
                self.tree.set_value(path, v);
            }
        } else if path == PRESET {
            let save = parsed.as_ref().and_then(|v| v.get("save")).is_some();
            let current = self
                .tree
                .get(PRESET)
                .map(|n| n.value.clone())
                .unwrap_or(Value::Null);
            match requested.as_ref().and_then(Value::as_str) {
                // A save names the preset being saved (VoidX sends `{"value":"<name>","save":"save"}`); "" is
                // accepted as "the current one".
                Some(name) if save && (name.is_empty() || current.as_str() == Some(name)) => {
                    self.saves += 1
                }
                // Save as (captured from VoidX): a save under an unused name stores the current state in the
                // first empty slot and makes it the active preset.
                Some(name) if save && self.save_as(name) => {}
                Some(_) if save => {}
                Some(name) if self.tree.validate_preset_select(name).is_ok() => {
                    self.load_preset(name)
                }
                _ => {}
            }
        } else if matches!(
            self.tree.get(path).map(|n| &n.kind),
            Some(Kind::PList { .. })
        ) {
            let name = requested.as_ref().and_then(Value::as_str).unwrap_or("");
            if let Ok(v) = self.tree.validate_model_select(path, name) {
                self.tree.set_value(path, json!(v));
            }
        } else if crate::policy::is_controller_link(path)
            || crate::policy::is_controller_target(path)
        {
            // Simulated knob assignment (a guess, see `Client::assign_knob`): a link holds a path.
            if let Some(v) = requested.filter(Value::is_string) {
                self.tree.set_value(path, v);
            }
        } else if path == WIFI_SSID || path == WIFI_PASSWORD {
            // Simulated provisioning: the real state strings are unconfirmed, so this only
            // distinguishes "has a network" from "has none".
            if let Some(v) = requested.filter(Value::is_string) {
                self.tree.set_value(path, v);
            }
            let has_ssid = self
                .tree
                .get(WIFI_SSID)
                .is_some_and(|n| n.value != json!(""));
            let state = if has_ssid {
                "CONNECTED"
            } else {
                "DISCONNECTED"
            };
            self.tree.set_value(WIFI_STATE, json!(state));
        } else if let Some(Ok(v)) = requested.map(|r| self.tree.validate_write(path, &r)) {
            self.tree.set_value(path, v);
        }
        let cur = self.tree.get(path)?.value.clone();
        Some(format!("{}:{}", path, json!({ "value": cur })))
    }

    /// Simulated preset switch: reset every `root\app` value to the capture, then apply a
    /// small deterministic variant per preset (block on/offs and a swapped chain) so the
    /// UI has something to reconcile. The real device loads that preset's stored values.
    fn load_preset(&mut self, name: &str) {
        if let Some(values) = self.stored.get(name).cloned() {
            for (p, v) in values {
                self.tree.set_value(&p, v);
            }
            self.tree.set_value(PRESET, json!(name));
            return;
        }
        let base: Vec<(String, Value)> = self
            .base
            .subtree("root\\app")
            .filter(|n| n.path != PRESET)
            .map(|n| (n.path.clone(), n.value.clone()))
            .collect();
        for (p, v) in base {
            self.tree.set_value(&p, v);
        }
        self.tree.set_value(PRESET, json!(name));
        let idx = self
            .tree
            .get("root\\presets")
            .and_then(|n| n.value.as_array().cloned())
            .and_then(|a| a.iter().position(|v| v.as_str() == Some(name)))
            .unwrap_or(0);
        if idx == 0 {
            return;
        }
        for (k, block) in ["gate", "comp", "drive", "ir", "eq"].iter().enumerate() {
            let p = format!("root\\app\\{block}\\on_off");
            let on = (idx >> k) & 1 == 1;
            self.tree
                .set_value(&p, json!(if on { "ON" } else { "OFF" }));
        }
        if idx % 2 == 1 {
            if let Ok(c) = crate::chain::Chain::from_tree(&self.tree).and_then(|c| c.moved(0, 3)) {
                self.tree.set_value(crate::chain::ROUTER, c.to_value());
            }
        }
    }

    /// Store the current `root\\app` state under a new name in the first empty slot.
    fn save_as(&mut self, name: &str) -> bool {
        let Some(mut list) = self
            .tree
            .get("root\\presets")
            .and_then(|n| n.value.as_array().cloned())
        else {
            return false;
        };
        if list.iter().any(|p| p.as_str() == Some(name)) {
            return false;
        }
        let Some(slot) = list.iter().position(|p| p.as_str() == Some("")) else {
            return false;
        };
        let content: Vec<(String, Value)> = self
            .tree
            .subtree("root\\app")
            .filter(|n| n.path != PRESET)
            .map(|n| (n.path.clone(), n.value.clone()))
            .collect();
        list[slot] = json!(name);
        self.tree.set_value("root\\presets", Value::Array(list));
        self.stored.insert(name.to_string(), content);
        self.tree.set_value(PRESET, json!(name));
        self.saves += 1;
        true
    }

    /// `dwrite root\presets:{"index":i,"chunk":-1,"value":"<zeros>"}`: a blank record empties the slot
    /// (confirmed on the pedal 2026-12-05, which does not shift later presets) and forgets what was
    /// stored under that name. Echoes the request without the value, like the pedal. Anything else is
    /// ignored.
    fn dwrite(&mut self, path: &str, body: Option<&str>) -> Option<String> {
        if MODEL_LISTS.contains(&path) {
            return self.dwrite_model(path, body);
        }
        if path != "root\\presets" {
            return None;
        }
        let v: Value = serde_json::from_str(body?).ok()?;
        let i = v.get("index")?.as_u64()? as usize;
        let blank = v
            .get("value")
            .and_then(Value::as_str)
            .is_some_and(|z| !z.is_empty() && z.bytes().all(|b| b == b'0'));
        if blank {
            let mut list = self.tree.get(path)?.value.as_array()?.clone();
            if let Some(name) = list.get(i).and_then(Value::as_str).map(String::from) {
                if !name.is_empty() {
                    self.stored.remove(&name);
                    list[i] = json!("");
                    self.tree.set_value(path, Value::Array(list));
                }
            }
        }
        Some(format!(
            "{}:{}",
            path,
            r#"{"index":"#.to_string() + &i.to_string() + r#","chunk":-1}"#
        ))
    }

    fn dwrite_model(&mut self, path: &str, body: Option<&str>) -> Option<String> {
        model_dwrite_in(&mut self.tree, Some(&mut self.models), path, body)
    }

    /// Step to the next (`+1`) or previous (`-1`) stored preset, wrapping.
    fn step_preset(&mut self, dir: i64) -> Option<String> {
        let names: Vec<String> = self
            .tree
            .get("root\\presets")?
            .value
            .as_array()?
            .iter()
            .filter_map(|v| v.as_str().filter(|s| !s.is_empty()).map(String::from))
            .collect();
        let cur = self.tree.get(PRESET)?.value.as_str()?.to_string();
        let i = names.iter().position(|n| *n == cur)? as i64;
        let next = names[(i + dir).rem_euclid(names.len() as i64) as usize].clone();
        self.load_preset(&next);
        Some(next)
    }

    /// `midi root:{"status":<0xCn|0xBn>,"data1":..,"data2":..}`: stands in for a MIDI message arriving at
    /// the pedal. UNCONFIRMED GUESS (see `Client::send_midi`): the real pedal is reached through its
    /// MIDI input, not this verb. Answers `root\midi:{"value":"<what happened>"}`.
    fn midi(&mut self, _path: &str, body: Option<&str>) -> Vec<String> {
        let Some(v) = body.and_then(|b| serde_json::from_str::<Value>(b).ok()) else {
            return vec![];
        };
        let (Some(status), Some(d1), d2) = (
            v.get("status").and_then(Value::as_u64),
            v.get("data1").and_then(Value::as_u64),
            v.get("data2").and_then(Value::as_u64).unwrap_or(0),
        ) else {
            return vec![];
        };
        let note = self.apply_midi(status, d1, d2);
        vec![format!("root\\midi:{}", json!({ "value": note }))]
    }

    /// CC `cc` arriving at a controller whose source is MIDI CC and whose address is `cc` (32-127): each of its
    /// links drives its parameter over the link's min..max percent of the parameter's range. Returns what
    /// happened, or `None` if no controller listens to this CC. UNCONFIRMED: modelled on the controller nodes
    /// in the tree, not on a captured pedal.
    fn apply_controllers(&mut self, cc: u64, value: u64) -> Option<String> {
        let bases: Vec<String> = self
            .tree
            .iter()
            .filter(|n| {
                crate::policy::is_controller_path(&format!("{}\\x", n.path))
                    && n.name().starts_with("ctl")
            })
            .map(|n| n.path.clone())
            .filter(|b| {
                self.tree
                    .get(&format!("{b}\\src"))
                    .is_some_and(|n| n.value == json!("MIDI CC"))
            })
            .filter(|b| {
                self.tree
                    .get(&format!("{b}\\opt1_address"))
                    .is_some_and(|n| n.value.as_f64().map(f64::round) == Some(cc as f64))
            })
            .collect();
        let mut notes = Vec::new();
        for b in bases {
            for k in 1..=3 {
                let num = |leaf: &str, d: f64| {
                    self.tree
                        .get(&format!("{b}\\lnk{k}\\{leaf}"))
                        .and_then(|n| n.value.as_f64())
                        .unwrap_or(d)
                };
                let (lo, hi) = (num("min", 0.0), num("max", 100.0));
                let Some(target) = self
                    .tree
                    .get(&format!("{b}\\lnk{k}\\lnk"))
                    .and_then(|n| n.value.as_str().map(String::from))
                    .filter(|t| !t.is_empty())
                else {
                    continue;
                };
                let frac = (lo + (hi - lo) * (value.min(127) as f64 / 127.0)) / 100.0;
                match self.tree.get(&target).map(|n| n.kind.clone()) {
                    Some(Kind::Float { min, max, .. }) => {
                        let x = min + (max - min) * frac;
                        self.tree.set_value(&target, json!(x));
                        notes.push(format!("set {target} to {x:.2}"));
                    }
                    // A link to an ON/OFF switch (the pedal links a gate's on_off): halfway is a GUESS.
                    Some(Kind::Enum { options, .. })
                        if options.iter().any(|o| o == "ON")
                            && options.iter().any(|o| o == "OFF") =>
                    {
                        let v = if frac >= 0.5 { "ON" } else { "OFF" };
                        self.tree.set_value(&target, json!(v));
                        notes.push(format!("set {target} {v}"));
                    }
                    _ => {}
                }
            }
        }
        (!notes.is_empty()).then(|| notes.join("; "))
    }

    fn apply_midi(&mut self, status: u64, d1: u64, d2: u64) -> String {
        let listens = self
            .tree
            .get("root\\settings\\misc\\midi_a")
            .and_then(|n| n.value.as_str().and_then(|s| s.parse::<u64>().ok()))
            .unwrap_or(0);
        if (status & 0x0F) != listens {
            return format!("ignored: the pedal listens on channel {}", listens + 1);
        }
        match status & 0xF0 {
            0xC0 => {
                let slot = self
                    .tree
                    .iter()
                    .find(|n| matches!(&n.kind, Kind::Ctrl { src, .. } if src == "midipc"))
                    .and_then(|n| n.value.as_array().cloned())
                    .and_then(|a| {
                        a.iter()
                            .enumerate()
                            .position(|(i, p)| p.as_u64() == Some(d1) && (i == 0 || d1 != 0))
                    });
                let name = slot.and_then(|i| {
                    self.tree
                        .get("root\\presets")?
                        .value
                        .get(i)?
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                });
                match name {
                    Some(n) => {
                        self.load_preset(&n);
                        format!("switched to preset {n}")
                    }
                    None => format!("ignored: no preset answers to PC {d1}"),
                }
            }
            0xB0 => {
                let target = self.tree.iter().find_map(|n| match &n.kind {
                    Kind::Ctrl { reference, src }
                        if src == "midicc" && n.value.as_f64() == Some(d1 as f64) =>
                    {
                        Some(reference.clone())
                    }
                    _ => None,
                });
                let Some(t) = target else {
                    return self
                        .apply_controllers(d1, d2)
                        .unwrap_or_else(|| format!("ignored: no control is mapped to CC {d1}"));
                };
                match self.tree.get(&t).map(|n| n.kind.clone()) {
                    Some(Kind::Action { .. }) => {
                        let dir = if t.ends_with("pst_up") { 1 } else { -1 };
                        match self.step_preset(dir) {
                            Some(n) => format!("switched to preset {n}"),
                            None => "ignored: no preset to step to".into(),
                        }
                    }
                    Some(Kind::Enum { options, .. })
                        if options.iter().any(|o| o == "ON")
                            && options.iter().any(|o| o == "OFF") =>
                    {
                        let on = d2 >= 64;
                        self.tree
                            .set_value(&t, json!(if on { "ON" } else { "OFF" }));
                        format!("set {t} {}", if on { "ON" } else { "OFF" })
                    }
                    Some(Kind::Float { min, max, .. }) => {
                        let x = min + (max - min) * (d2.min(127) as f64 / 127.0);
                        self.tree.set_value(&t, json!(x));
                        format!("set {t} to {x:.2}")
                    }
                    _ => format!("ignored: CC {d1} targets something it cannot set"),
                }
            }
            _ => "ignored: only program change and control change are supported".into(),
        }
    }

    /// `dmove root\presets:{"index":i,"index2":j}`: takes the preset out of `i` and puts it in `j`. The
    /// real pedal (captured 2026-12-05) just echoes the request, so the list has to be read back.
    fn dmove(&mut self, path: &str, body: Option<&str>) -> Option<String> {
        if path != "root\\presets" && !MODEL_LISTS.contains(&path) {
            return None;
        }
        let v: Value = serde_json::from_str(body?).ok()?;
        let (i, j) = (
            v.get("index")?.as_u64()? as usize,
            v.get("index2")?.as_u64()? as usize,
        );
        let mut list = self.tree.get(path)?.value.as_array()?.clone();
        if i < list.len() && j < list.len() {
            let item = list.remove(i);
            list.insert(j, item);
            let len = list.len();
            self.tree.set_value(path, Value::Array(list));
            if MODEL_LISTS.contains(&path) {
                self.models.move_slot(path, i, j, len);
            }
        }
        Some(format!("dmove {path}:{}", body?))
    }
}

/// Lists of models and IRs that VoidX fills with `dwrite` (chunks of a file).
const MODEL_LISTS: [&str; 3] = ["root\\nam_amp", "root\\nam_drive", "root\\ir_list"];
const PRESET: &str = "root\\app\\preset";

impl Transport for SimDevice {
    fn request(&mut self, lines: &[String]) -> Result<String> {
        Ok(self.handle_frame(&lines.join(LINE_SEP)))
    }
}

/// VoidX adding a model or IR (captured 2026-12-06 against `stompsim`): `dwrite root\\nam_amp:{"index":i,
/// "chunk":0,"value":"<128 bytes hex>"}`, the first 128 bytes holding the name (NUL padded). What follows
/// the first message is NOT known yet (a fake that stayed silent made VoidX stop), so this only answers each
/// chunk the way the pedal answers preset writes (the request without its value, with the verb in front) and
/// puts the name in the list, to let VoidX carry on and show us the rest. A blank record (all zeros) empties
/// the slot. Shared by `SimDevice` and `stompsim`. `None` for a path that is not a model or IR list.
pub fn model_dwrite(tree: &mut Tree, path: &str, body: Option<&str>) -> Option<String> {
    model_dwrite_in(tree, None, path, body)
}

/// What the simulator keeps of the models and IRs put in its lists: the chunks after the name header, by list and slot.
#[derive(Default, Clone)]
pub struct ModelStore(
    std::collections::HashMap<(String, usize), std::collections::BTreeMap<i64, String>>,
);

impl ModelStore {
    /// A slot's list is reordered like the names: take the data out of `from`, put it in `to`.
    fn move_slot(&mut self, list: &str, from: usize, to: usize, len: usize) {
        let mut all: Vec<Option<std::collections::BTreeMap<i64, String>>> = (0..len)
            .map(|k| self.0.remove(&(list.to_string(), k)))
            .collect();
        let item = all.remove(from);
        all.insert(to, item);
        for (k, d) in all.into_iter().enumerate() {
            if let Some(d) = d {
                self.0.insert((list.to_string(), k), d);
            }
        }
    }
}

/// [`model_dwrite`], keeping the chunks when given a store (the in-process simulator does, `stompsim` does not).
/// A record with a name at chunk 0 (upload) or -1 (rename, captured 2026-12-09) names the slot; a blank one empties it.
pub fn model_dwrite_in(
    tree: &mut Tree,
    mut store: Option<&mut ModelStore>,
    path: &str,
    body: Option<&str>,
) -> Option<String> {
    if !MODEL_LISTS.contains(&path) {
        return None;
    }
    let v: Value = serde_json::from_str(body?).ok()?;
    let i = v.get("index")?.as_u64()? as usize;
    let chunk = v.get("chunk").and_then(Value::as_i64).unwrap_or(0);
    let hex = v.get("value").and_then(Value::as_str).unwrap_or("");
    let mut list = tree.get(path)?.value.as_array()?.clone();
    if i < list.len() {
        let key = (path.to_string(), i);
        if !hex.is_empty() && hex.bytes().all(|b| b == b'0') {
            list[i] = json!("");
            tree.set_value(path, Value::Array(list));
            if let Some(s) = store.as_deref_mut() {
                s.0.remove(&key);
            }
        } else if (chunk == 0 || chunk == -1) && hex.len() >= 2 {
            let bytes: Vec<u8> = (0..hex.len() / 2)
                .map_while(|k| u8::from_str_radix(hex.get(2 * k..2 * k + 2)?, 16).ok())
                .collect();
            let name = String::from_utf8_lossy(bytes.split(|b| *b == 0).next().unwrap_or(&[]))
                .into_owned();
            if !name.is_empty() {
                list[i] = json!(name);
                tree.set_value(path, Value::Array(list));
                if chunk == 0 {
                    if let Some(s) = store.as_deref_mut() {
                        s.0.remove(&key); // a new upload starts the slot's data afresh
                    }
                }
            }
        } else if chunk >= 1 {
            if let Some(s) = store {
                s.0.entry(key).or_default().insert(chunk, hex.to_string());
            }
        }
    }
    Some(format!("{path}:{}", json!({ "index": i, "chunk": chunk })))
}

/// `dread <list>:{"index":i,"chunk":c}`: one 1024-byte (2048 hex character) piece of a model, as the real pedal answers
/// (captured 2026-12-09): `{"index":i,"size":<bytes of gzip>,"chunk":c,"value":"<hex>"}`, chunks counted from 1. A slot
/// holding something uploaded here gives that back; any other named slot gives a small stand-in model.
pub fn model_dread(
    tree: &Tree,
    store: &ModelStore,
    path: &str,
    body: Option<&str>,
) -> Option<String> {
    if path != crate::namfile::NAM_AMP_LIST && path != crate::namfile::NAM_DRIVE_LIST {
        return None;
    }
    let v: Value = serde_json::from_str(body?).ok()?;
    let i = v.get("index")?.as_u64()? as usize;
    let chunk = v.get("chunk")?.as_i64()?;
    let name = tree
        .get(path)?
        .value
        .as_array()?
        .get(i)?
        .as_str()?
        .to_string();
    if name.is_empty() || chunk < 1 {
        return None;
    }
    let chunks: Vec<String> = match store.0.get(&(path.to_string(), i)) {
        Some(m) => m.values().cloned().collect(),
        None => {
            let nam = format!(
                "{{\"version\":\"0.5.4\",\"architecture\":\"WaveNet\",\"metadata\":{{\"name\":{}}},\"weights\":[0.1,0.2]}}",
                json!(name)
            );
            crate::namfile::nam_chunks(&name, nam.as_bytes())
                .ok()?
                .split_off(1)
        }
    };
    // An upload's text is the hex of the gzip stream, then the characters "gz", then zeros; the pedal itself hands back
    // the stream's bytes (zero-padded to a whole chunk), as captured, so rebuild that.
    let text = chunks.concat();
    let g = text.find(crate::namfile::NAM_MARK).unwrap_or(text.len());
    let mut bytes: Vec<u8> = (0..g / 2)
        .map_while(|k| u8::from_str_radix(text.get(2 * k..2 * k + 2)?, 16).ok())
        .collect();
    let size = bytes.len();
    bytes.resize(
        size.div_ceil(crate::namfile::NAM_CHUNK) * crate::namfile::NAM_CHUNK,
        0,
    );
    let piece = bytes
        .chunks(crate::namfile::NAM_CHUNK)
        .nth(chunk as usize - 1)?;
    let value: String = piece.iter().map(|b| format!("{b:02x}")).collect();
    Some(format!(
        "{path}:{}",
        json!({ "index": i, "size": size, "chunk": chunk, "value": value })
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FX: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

    fn req(d: &mut SimDevice, line: &str) -> String {
        d.request(&[line.to_string()]).unwrap()
    }

    #[test]
    fn malformed_unknown_and_bad_writes_are_ignored() {
        let mut d = SimDevice::from_browse(FX).unwrap();
        assert_eq!(req(&mut d, "nonsense"), "");
        assert_eq!(req(&mut d, "frobnicate root"), "");
        // write to unknown path, and a write with no body
        assert_eq!(req(&mut d, "write root\\nope:{\"value\":1}"), "");
        let gate = req(&mut d, "write root\\app\\gate\\on_off");
        assert!(gate.starts_with("root\\app\\gate\\on_off:"));
        // saving under the name of a different existing preset changes nothing
        let saves = d.saves;
        req(
            &mut d,
            "write root\\app\\preset:{\"value\":\"Ambient Clean - CR\",\"save\":\"save\"}",
        );
        assert_eq!(d.saves, saves);
        // saving under an unused name is a save as: first empty slot, now the active preset
        req(
            &mut d,
            "write root\\app\\preset:{\"value\":\"zzz\",\"save\":\"save\"}",
        );
        assert_eq!(d.saves, saves + 1);
        assert_eq!(d.tree().get("root\\app\\preset").unwrap().value, "zzz");
        assert!(d
            .tree()
            .get("root\\presets")
            .unwrap()
            .value
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "zzz"));
        // a router write that fails validation keeps the old value
        let before = d.tree().get("root\\app\\router").unwrap().value.clone();
        req(&mut d, "write root\\app\\router:{\"value\":[[\"x\"]]}");
        assert_eq!(d.tree().get("root\\app\\router").unwrap().value, before);
        // router write whose value is not a valid chain
        req(&mut d, "write root\\app\\router");
        assert_eq!(d.tree().get("root\\app\\router").unwrap().value, before);
    }

    #[test]
    fn model_and_ir_uploads_are_acknowledged_and_named() {
        let mut d =
            SimDevice::from_browse(include_str!("../../../tests/fixtures/pro_tree.txt")).unwrap();
        let name = "BCAT ER30 12AX7 Clean BRI DI";
        let hex: String = name
            .bytes()
            .chain(std::iter::repeat_n(0, 128 - name.len()))
            .map(|b| format!("{b:02x}"))
            .collect();
        let r = req(
            &mut d,
            &format!("dwrite root\\nam_amp:{{\"index\":10,\"chunk\":0,\"value\":\"{hex}\"}}"),
        );
        assert_eq!(r, "root\\nam_amp:{\"chunk\":0,\"index\":10}");
        assert_eq!(d.tree.get("root\\nam_amp").unwrap().value[10], name);
        // a later chunk is acknowledged but does not rename the slot
        let r = req(
            &mut d,
            "dwrite root\\nam_amp:{\"index\":10,\"chunk\":1,\"value\":\"1f8b\"}",
        );
        assert!(r.contains("\"chunk\":1"));
        assert_eq!(d.tree.get("root\\nam_amp").unwrap().value[10], name);
        // a blank record empties the slot; an IR list answers the same way
        let zeros = "0".repeat(256);
        req(
            &mut d,
            &format!("dwrite root\\nam_amp:{{\"index\":10,\"chunk\":-1,\"value\":\"{zeros}\"}}"),
        );
        assert_eq!(d.tree.get("root\\nam_amp").unwrap().value[10], "");
        assert!(req(
            &mut d,
            "dwrite root\\ir_list:{\"index\":3,\"chunk\":0,\"value\":\"4142\"}"
        )
        .contains("\"index\":3"));
        assert_eq!(d.tree.get("root\\ir_list").unwrap().value[3], "AB");
        // an unknown list or a bad index is ignored
        assert_eq!(
            req(&mut d, "dwrite root\\other:{\"index\":0,\"chunk\":0}"),
            ""
        );
        req(
            &mut d,
            "dwrite root\\nam_amp:{\"index\":999,\"chunk\":0,\"value\":\"4142\"}",
        );
    }

    #[test]
    fn dmove_edge_cases() {
        let mut d = SimDevice::from_browse(FX).unwrap();
        assert_eq!(
            req(&mut d, "dmove root\\other:{\"index\":0,\"index2\":1}"),
            ""
        );
        assert_eq!(req(&mut d, "dmove root\\presets"), "");
        assert_eq!(req(&mut d, "dmove root\\presets:{\"index\":\"a\"}"), "");
        // out of range indices leave the list alone but still answer
        let before = d.tree().get("root\\presets").unwrap().value.clone();
        let r = req(&mut d, "dmove root\\presets:{\"index\":0,\"index2\":99999}");
        assert!(r.starts_with("dmove root\\presets:"));
        assert_eq!(d.tree().get("root\\presets").unwrap().value, before);
    }

    #[test]
    fn a_router_write_cannot_move_a_fixed_slot_and_an_empty_tree_is_harmless() {
        let mut d = SimDevice::from_browse(FX).unwrap();
        let c = crate::chain::Chain::from_tree(d.tree()).unwrap();
        if let Some(f) = c.fixed.iter().position(|f| *f) {
            let other = (0..c.slots.len()).find(|&i| i != f && !c.fixed[i]).unwrap();
            let mut bad = c.clone();
            bad.slots.swap(f, other);
            let line = format!(
                "write root\\app\\router:{}",
                json!({ "value": bad.to_value() })
            );
            req(&mut d, &line);
            assert_eq!(crate::chain::Chain::from_tree(d.tree()).unwrap(), c);
        }
        // no router in the tree: the fixed-slot probe just says "no"
        let mut e = SimDevice::from_browse("root\\a:{\"type\":\"array\",\"value\":1}").unwrap();
        assert!(req(&mut e, "write root\\a:{\"value\":2}").starts_with("root\\a:"));
    }
}
