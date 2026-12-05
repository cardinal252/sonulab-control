//! The signal chain: `root\app\router` as 14 slots, each holding a block instance path
//! (`root\app\gate`) or "" (empty). Some slots are `fixed` (amp, delay, reverb positions)
//! and may not be moved, emptied or filled.
//!
//! Wire shape (observed from VoidX): one flat list of 27 entries inside an outer list,
//! `[[p0,"s",p1,"s",…,p12,"s",p13]]`; slot `i` is entry `2*i`. Every change is ONE write of
//! the whole new list. Nothing here touches the device: operations return a new [`Chain`]
//! and `to_value()` gives the value to write.

use crate::error::{Error, Result};
use crate::node::{Kind, Tree};
use serde_json::Value;
use std::collections::HashSet;

pub const ROUTER: &str = "root\\app\\router";
pub const SLOTS: usize = 14;
const ENTRIES: usize = SLOTS * 2 - 1;

#[derive(Debug, Clone, PartialEq)]
pub struct Chain {
    pub slots: Vec<String>,
    pub fixed: Vec<bool>,
    /// The token after each slot (entry `2*i+1`), `"s"` in every capture so far. They are
    /// unexplained (maybe series/parallel routing), so they are kept verbatim, travel with
    /// their slot when it moves, and are never edited. The last slot has no token ("").
    pub links: Vec<String>,
}

/// The token every capture has; anything else is unknown routing and read-only.
pub const DEFAULT_LINK: &str = "s";
/// The parallel-link token as the pedal stores it: lowercase "p" (series is "s"). VoidX writes uppercase "P" and the
/// pedal accepts it and stores "p" (tested on a real pedal, docs/protocol.md), so "P" is read as "p".
/// It is accepted by the simulator only; the app refuses every chain write to real hardware.
pub const PARALLEL_LINK: &str = "p";

fn rej<T>(msg: impl Into<String>) -> Result<T> {
    Err(Error::Rejected(msg.into()))
}

/// Is `path` a block instance (an `item` of type `block` directly under `root\app`)?
pub fn is_block(tree: &Tree, path: &str) -> bool {
    path.starts_with("root\\app\\")
        && tree
            .get(path)
            .is_some_and(|n| matches!(&n.kind, Kind::Item { item_type } if item_type == "block"))
}

impl Chain {
    /// Parse the router node's current value and `fixed` flags.
    pub fn from_tree(tree: &Tree) -> Result<Chain> {
        let node = tree
            .get(ROUTER)
            .ok_or_else(|| Error::NotFound(ROUTER.into()))?;
        let fixed_entries: Vec<bool> = node
            .meta
            .get("fixed")
            .and_then(|f| f.get(0))
            .and_then(Value::as_array)
            .map(|a| a.iter().map(|b| b.as_bool().unwrap_or(false)).collect())
            .unwrap_or_default();
        Chain::from_value(&node.value, &fixed_entries)
    }

    /// `fixed_entries` is the router's flat `fixed` list (entry `2*i` is slot `i`).
    pub fn from_value(value: &Value, fixed_entries: &[bool]) -> Result<Chain> {
        let Some(entries) = value.get(0).and_then(Value::as_array) else {
            return rej("router value must be a list holding one list");
        };
        if value.as_array().map(Vec::len) != Some(1) || entries.len() != ENTRIES {
            return rej(format!("router list must have {ENTRIES} entries"));
        }
        let mut slots = Vec::with_capacity(SLOTS);
        let mut links = Vec::with_capacity(SLOTS);
        for (i, e) in entries.iter().enumerate() {
            let Some(s) = e.as_str() else {
                return rej("router entries must be strings");
            };
            if i % 2 == 0 {
                slots.push(s.to_string());
            } else {
                // the pedal stores "p" but VoidX writes "P": one spelling inside the app
                links.push(if s == "P" {
                    PARALLEL_LINK.to_string()
                } else {
                    s.to_string()
                });
            }
        }
        links.push(String::new());
        let fixed = (0..SLOTS)
            .map(|i| fixed_entries.get(2 * i).copied().unwrap_or(false))
            .collect();
        Ok(Chain {
            slots,
            fixed,
            links,
        })
    }

    /// The value to write to `root\app\router`.
    pub fn to_value(&self) -> Value {
        let mut e: Vec<Value> = Vec::with_capacity(ENTRIES);
        for (i, s) in self.slots.iter().enumerate() {
            if i > 0 {
                e.push(self.links[i - 1].as_str().into());
            }
            e.push(s.as_str().into());
        }
        Value::Array(vec![Value::Array(e)])
    }

    /// True when any link token is not the usual "s": routing this app does not understand.
    pub fn has_special_routing(&self) -> bool {
        self.links[..SLOTS - 1]
            .iter()
            .any(|l| l != DEFAULT_LINK && l != PARALLEL_LINK)
    }

    fn check_slot(&self, i: usize) -> Result<()> {
        if i >= SLOTS {
            return rej(format!("slot {i} does not exist"));
        }
        Ok(())
    }

    /// Every non-empty slot is an existing block, used once.
    pub fn validate(&self, tree: &Tree) -> Result<()> {
        let mut seen = HashSet::new();
        for p in self.slots.iter().filter(|p| !p.is_empty()) {
            if !is_block(tree, p) {
                return rej(format!("{p} is not a block"));
            }
            if !seen.insert(p) {
                return rej(format!("{p} appears more than once"));
            }
        }
        Ok(())
    }

    /// Move the block in slot `from` to slot `to`; non-fixed slots in between shift along
    /// (empty slots shift too) and fixed slots keep their index.
    pub fn moved(&self, from: usize, to: usize) -> Result<Chain> {
        self.check_slot(from)?;
        self.check_slot(to)?;
        if self.fixed[from] || self.fixed[to] {
            return rej("locked slots cannot be moved");
        }
        if self.slots[from].is_empty() {
            return rej("nothing to move in an empty slot");
        }
        let (lo, hi) = (from.min(to), from.max(to));
        let pos: Vec<usize> = (lo..=hi).filter(|&i| !self.fixed[i]).collect();
        // A slot's link token travels with it; a token has no place after the last slot,
        // and a slot arriving from there gets the default.
        let tok = |i: usize| {
            if i < SLOTS - 1 {
                self.links[i].clone()
            } else {
                DEFAULT_LINK.to_string()
            }
        };
        let mut contents: Vec<(String, String)> = pos
            .iter()
            .map(|&i| (self.slots[i].clone(), tok(i)))
            .collect();
        let a = pos.iter().position(|&i| i == from).expect("from in range");
        let b = pos.iter().position(|&i| i == to).expect("to in range");
        let item = contents.remove(a);
        contents.insert(b, item);
        let mut out = self.clone();
        for (&i, (c, l)) in pos.iter().zip(contents) {
            out.slots[i] = c;
            if i < SLOTS - 1 {
                out.links[i] = l;
            }
        }
        Ok(out)
    }

    /// Put an existing block instance into an empty, unlocked slot.
    pub fn inserted(&self, slot: usize, path: &str, tree: &Tree) -> Result<Chain> {
        self.check_slot(slot)?;
        if self.fixed[slot] {
            return rej("locked slots cannot be changed");
        }
        if !self.slots[slot].is_empty() {
            return rej("slot is not empty");
        }
        if !is_block(tree, path) {
            return rej(format!("{path} is not a block"));
        }
        if self.slots.iter().any(|s| s == path) {
            return rej(format!("{path} is already in the chain"));
        }
        let mut out = self.clone();
        out.slots[slot] = path.to_string();
        Ok(out)
    }

    /// Empty an unlocked slot. (The device has no single-block remove; this is one router write.)
    pub fn removed(&self, slot: usize) -> Result<Chain> {
        self.check_slot(slot)?;
        if self.fixed[slot] {
            return rej("locked slots cannot be removed");
        }
        if self.slots[slot].is_empty() {
            return rej("slot is already empty");
        }
        let mut out = self.clone();
        out.slots[slot].clear();
        Ok(out)
    }
}

impl Tree {
    /// Validate a proposed router value against the current chain: right shape, no
    /// duplicates, only existing blocks, and every locked slot unchanged.
    pub fn validate_router_write(&self, value: &Value) -> Result<Value> {
        let current = Chain::from_tree(self)?;
        let proposed = Chain::from_value(value, &flat_fixed(&current.fixed))?;
        proposed.validate(self)?;
        // Link tokens are read-only: the proposal may not contain a special token the
        // device did not already have.
        let mut known: Vec<&String> = current.links[..SLOTS - 1]
            .iter()
            .filter(|l| *l != DEFAULT_LINK && *l != PARALLEL_LINK)
            .collect();
        for l in proposed.links[..SLOTS - 1]
            .iter()
            .filter(|l| *l != DEFAULT_LINK && *l != PARALLEL_LINK)
        {
            match known.iter().position(|k| *k == l) {
                Some(i) => {
                    known.remove(i);
                }
                None => return rej(format!("unknown routing token {l:?}")),
            }
        }
        for i in (0..SLOTS).filter(|&i| current.fixed[i]) {
            if proposed.slots[i] != current.slots[i] {
                return rej(format!("slot {i} is locked"));
            }
        }
        Ok(proposed.to_value())
    }

    /// A model/IR/NAM picker: `path` must be a `plist` node (not the preset itself) outside
    /// the protected areas, whose `ref` list holds `name`. Returns the name to write.
    /// UNCONFIRMED against hardware: assumed to behave like the preset plist (write by name).
    pub fn validate_model_select(&self, path: &str, name: &str) -> Result<String> {
        if crate::node::is_protected_path(path) || path == "root\\app\\preset" {
            return rej(format!("{path}: not a model picker"));
        }
        let node = self
            .get(path)
            .ok_or_else(|| Error::NotFound(path.to_string()))?;
        let Kind::PList { reference } = &node.kind else {
            return rej(format!("{path}: not a model picker"));
        };
        if crate::node::is_protected_path(reference) {
            return rej(format!("{path}: list is protected"));
        }
        let listed = self
            .get(reference)
            .and_then(|n| n.value.as_array())
            .is_some_and(|a| a.iter().any(|v| v.as_str() == Some(name)));
        if name.is_empty() || !listed {
            return rej(format!("{path}: unknown model {name:?}"));
        }
        Ok(name.to_string())
    }

    /// A preset can be selected only by the exact name of a stored preset.
    pub fn validate_preset_select(&self, name: &str) -> Result<()> {
        let listed = self
            .get("root\\presets")
            .and_then(|n| n.value.as_array())
            .is_some_and(|a| a.iter().any(|v| v.as_str() == Some(name)));
        if name.is_empty() || !listed {
            return rej(format!("unknown preset: {name:?}"));
        }
        Ok(())
    }
}

fn flat_fixed(fixed: &[bool]) -> Vec<bool> {
    let mut v = vec![false; ENTRIES];
    for (i, f) in fixed.iter().enumerate() {
        v[2 * i] = *f;
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const FX: &str = include_str!("../../../tests/fixtures/pro_tree.txt");
    fn tree() -> Tree {
        Tree::from_browse(FX).unwrap()
    }
    fn chain() -> Chain {
        Chain::from_tree(&tree()).unwrap()
    }
    fn names(c: &Chain) -> Vec<String> {
        c.slots
            .iter()
            .map(|s| s.rsplit('\\').next().unwrap().to_string())
            .collect()
    }
    fn p(n: &str) -> String {
        format!("root\\app\\{n}")
    }

    #[test]
    fn parses_fixture_slots_and_locks() {
        let c = chain();
        assert_eq!(c.slots.len(), 14);
        assert_eq!(
            names(&c),
            "gate pitch exp comp mod_pre drive amp ir eq  mod delay reverb "
                .split(' ')
                .collect::<Vec<_>>()
        );
        let locked: Vec<usize> = (0..SLOTS).filter(|&i| c.fixed[i]).collect();
        assert_eq!(locked, vec![6, 11, 12]); // amp, delay, reverb
        assert_eq!(
            Chain::from_tree(&tree()).unwrap().to_value(),
            tree().get(ROUTER).unwrap().value
        );
    }

    #[test]
    fn replays_observed_voidx_move_eq_from_slot_8_to_4() {
        let moved = chain().moved(8, 4).unwrap();
        assert_eq!(
            names(&moved),
            "gate pitch exp comp eq mod_pre amp drive ir  mod delay reverb "
                .split(' ')
                .collect::<Vec<_>>()
        );
        assert_eq!(moved.slots[6], p("amp")); // locked amp kept its index
    }

    #[test]
    fn an_uppercase_p_is_read_as_the_parallel_token() {
        // VoidX writes "P"; a real pedal accepts it and stores "p".
        let t = tree();
        let mut v = Chain::from_tree(&t).unwrap().to_value();
        v[0][3] = "P".into();
        let c = Chain::from_value(&v, &[]).unwrap();
        assert_eq!(c.links[1], PARALLEL_LINK);
        assert!(!c.has_special_routing());
    }

    #[test]
    fn the_parallel_token_is_accepted_but_other_unknown_tokens_still_are_not() {
        let t = tree();
        let mut c = Chain::from_tree(&t).unwrap();
        c.links[2] = PARALLEL_LINK.to_string();
        assert!(!c.has_special_routing());
        assert!(t.validate_router_write(&c.to_value()).is_ok());
        c.links[2] = "x".to_string();
        assert!(t.validate_router_write(&c.to_value()).is_err());
    }

    #[test]
    fn unknown_link_tokens_round_trip_and_travel_with_their_slot() {
        // made-up token "x" after slot 8 (EQ)
        let mut v = tree().get(ROUTER).unwrap().value.clone();
        v[0][17] = json!("x");
        let t = {
            let mut t = tree();
            t.set_value(ROUTER, v.clone());
            t
        };
        let c = Chain::from_tree(&t).unwrap();
        assert_eq!(c.to_value(), v); // untouched round trip
        assert!(c.has_special_routing());
        assert!(!chain().has_special_routing());
        let m = c.moved(8, 4).unwrap();
        assert_eq!(m.slots[4], p("eq"));
        assert_eq!(m.links[4], "x"); // travelled with EQ
        assert_eq!(m.links[8], "s"); // slot 8 now holds ir, which had "s"
        assert_eq!(m.to_value()[0][9], json!("x"));
        // and the whole-list validator accepts it but refuses a token it never had
        assert!(t.validate_router_write(&m.to_value()).is_ok());
        let mut invented = chain().to_value();
        invented[0][1] = json!("y");
        assert!(tree().validate_router_write(&invented).is_err());
        // insert/remove leave tokens alone
        assert_eq!(c.removed(8).unwrap().links[8], "x");
        assert_eq!(c.inserted(9, &p("pitch_time"), &t).unwrap().links, c.links);
    }

    #[test]
    fn move_to_the_right_over_empty_slots_and_back() {
        let c = chain();
        let m = c.moved(0, 9).unwrap();
        assert_eq!(m.slots[9], p("gate"));
        assert_eq!(m.slots[6], p("amp"));
        assert_eq!(m.slots[0], p("pitch"));
        assert_eq!(m.slots[8], ""); // the empty slot shifted left
        assert_eq!(m.moved(9, 0).unwrap(), c);
    }

    #[test]
    fn move_rules() {
        let c = chain();
        assert!(c.moved(6, 5).is_err()); // from locked
        assert!(c.moved(5, 6).is_err()); // onto locked
        assert!(c.moved(9, 2).is_err()); // from empty
        assert!(c.moved(0, 14).is_err());
        assert_eq!(c.moved(3, 3).unwrap(), c);
    }

    #[test]
    fn insert_rules() {
        let t = tree();
        let c = chain();
        let ok = c.inserted(9, &p("pitch_time"), &t).unwrap();
        assert_eq!(ok.slots[9], p("pitch_time"));
        assert!(c.inserted(9, &p("gate"), &t).is_err()); // duplicate
        assert!(c.inserted(0, &p("pitch_time"), &t).is_err()); // occupied
        assert!(c.inserted(13, &p("nope"), &t).is_err()); // unknown
        assert!(c.inserted(13, "root\\sys", &t).is_err()); // not a block
        assert!(c.inserted(13, "root\\app\\gate\\threshold", &t).is_err());
        let mut locked_empty = c.clone();
        locked_empty.slots[6].clear();
        assert!(locked_empty.inserted(6, &p("pitch_time"), &t).is_err());
    }

    #[test]
    fn remove_rules() {
        let c = chain();
        let r = c.removed(1).unwrap();
        assert_eq!(r.slots[1], "");
        assert!(r.removed(1).unwrap_err().to_string().contains("empty"));
        assert!(c.removed(6).is_err());
        assert!(c.removed(11).is_err());
        assert!(c.removed(12).is_err());
    }

    #[test]
    fn router_write_validation() {
        let t = tree();
        let good = chain().moved(8, 4).unwrap().to_value();
        assert_eq!(t.validate_router_write(&good).unwrap(), good);
        // duplicate
        let mut dup = chain();
        dup.slots[9] = p("gate");
        assert!(t.validate_router_write(&dup.to_value()).is_err());
        // locked slot changed
        let mut lock = chain();
        lock.slots[6] = p("ir");
        lock.slots[7] = p("amp");
        assert!(t.validate_router_write(&lock.to_value()).is_err());
        // unknown / non-block instance
        let mut bad = chain();
        bad.slots[9] = "root\\sys\\_name".into();
        assert!(t.validate_router_write(&bad.to_value()).is_err());
        // shape
        for v in [
            json!([]),
            json!([[]]),
            json!("x"),
            json!([["a"]]),
            json!(null),
        ] {
            assert!(t.validate_router_write(&v).is_err(), "{v}");
        }
        let mut sep = chain().to_value();
        sep[0][1] = json!("x");
        assert!(t.validate_router_write(&sep).is_err());
    }

    #[test]
    fn model_select_validation() {
        let t = tree();
        let amp = "root\\app\\amp\\model";
        assert_eq!(
            t.validate_model_select(amp, "CR - Cali").unwrap(),
            "CR - Cali"
        );
        assert!(t
            .validate_model_select("root\\app\\drive\\model", "The Big Fuzzy")
            .is_ok());
        assert!(t
            .validate_model_select("root\\app\\ir\\ir2\\ir", "CR - British Cab 57")
            .is_ok());
        assert!(t
            .validate_model_select("root\\app\\amp\\nam2\\model", "CR - Cali")
            .is_ok());
        assert!(t.validate_model_select(amp, "").is_err()); // empty slots are not models
        assert!(t.validate_model_select(amp, "Nope").is_err());
        assert!(t.validate_model_select(amp, "The Big Fuzzy").is_err()); // a drive in the amp list
        assert!(t
            .validate_model_select("root\\app\\amp\\gain", "x")
            .is_err()); // not a plist
        assert!(t
            .validate_model_select("root\\app\\preset", "Ambient Clean - CR")
            .is_err());
        assert!(t
            .validate_model_select("root\\nam_amp", "CR - Cali")
            .is_err());
        assert!(matches!(
            t.validate_model_select("root\\nope", "x"),
            Err(Error::NotFound(_))
        ));
    }

    #[test]
    fn preset_select_validation() {
        let t = tree();
        assert!(t.validate_preset_select("Ambient Clean - CR").is_ok());
        assert!(t.validate_preset_select("").is_err());
        assert!(t.validate_preset_select("Nope").is_err());
    }

    #[test]
    fn every_fixture_block_is_recognised_and_non_blocks_are_not() {
        let t = tree();
        let blocks = t.iter().filter(|n| is_block(&t, &n.path)).count();
        assert_eq!(blocks, 24);
        assert!(!is_block(&t, "root\\app"));
    }

    #[test]
    fn malformed_router_values_are_rejected() {
        assert!(matches!(
            Chain::from_tree(&Tree::default()),
            Err(Error::NotFound(_))
        ));
        let mut entries = vec![json!("gate"); ENTRIES];
        entries[3] = json!(5);
        assert!(Chain::from_value(&json!([entries]), &[]).is_err());
    }

    #[test]
    fn the_last_slot_moves_with_the_default_link() {
        let mut c = chain();
        c.fixed = vec![false; SLOTS];
        c.slots[SLOTS - 1] = "root\\app\\gate".into();
        let m = c.moved(SLOTS - 1, 0).unwrap();
        assert_eq!(m.slots[0], c.slots[SLOTS - 1]);
        assert_eq!(m.links[0], DEFAULT_LINK);
    }

    #[test]
    fn model_pickers_over_protected_lists_are_refused() {
        let mut text = FX.to_string();
        text.push_str("\r\nroot\\app\\x\\model:{\"desc\":\"m\",\"value\":\"a\",\"type\":\"plist\",\"ref\":\"root\\\\sys\\\\list\"}");
        let t = Tree::from_browse(&text).unwrap();
        let e = t
            .validate_model_select("root\\app\\x\\model", "a")
            .unwrap_err()
            .to_string();
        assert!(e.contains("protected"), "{e}");
    }
}
