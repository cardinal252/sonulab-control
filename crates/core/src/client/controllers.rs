//! MIDI sent to the pedal and the pedal's own controllers (CC to parameter links).

use super::*;

/// One link of a controller: which of its three links, the CC it answers to, the parameter and its range in percent.
#[derive(Debug, Clone, PartialEq)]
pub struct ControllerLink {
    pub slot: u8,
    pub cc: u8,
    pub target: String,
    pub min: f64,
    pub max: f64,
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

impl<T: Transport> Client<T> {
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
}
