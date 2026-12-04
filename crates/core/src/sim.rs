//! A simulated StompStation: speaks the real wire protocol from a captured tree.
//! Used by every automated test so no hardware is needed.

use crate::client::Transport;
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
    /// Number of frames handled (handy for asserting on traffic in tests).
    pub frames_handled: usize,
}

impl SimDevice {
    pub fn from_browse(browse_text: &str) -> Result<Self> {
        let tree = Tree::from_browse(browse_text)?;
        Ok(Self {
            base: tree.clone(),
            saves: 0,
            tree,
            frames_handled: 0,
        })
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

    /// `dmove root\presets:{"index":i,"index2":j}`. UNCONFIRMED GUESS: the real reply is
    /// not known; the simulator answers with the new `root\presets` list.
    fn dmove(&mut self, path: &str, body: Option<&str>) -> Option<String> {
        if path != "root\\presets" {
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
            self.tree.set_value(path, Value::Array(list));
        }
        Some(format!(
            "{}:{}",
            path,
            json!({ "value": self.tree.get(path)?.value })
        ))
    }
}

const PRESET: &str = "root\\app\\preset";

impl Transport for SimDevice {
    fn request(&mut self, lines: &[String]) -> Result<String> {
        Ok(self.handle_frame(&lines.join(LINE_SEP)))
    }
}
