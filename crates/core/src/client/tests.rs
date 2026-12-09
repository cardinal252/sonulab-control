//! Tests for the client, run against the built-in simulated pedal.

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
        SimDevice::from_browse(include_str!("../../../../tests/fixtures/pro_tree.txt")).unwrap(),
    );
    assert_eq!(c.wifi_state().unwrap(), "DISCONNECTED");
    c.join_wifi("Home", "correct horse").unwrap();
    assert_eq!(c.wifi_state().unwrap(), "CONNECTED");
    assert!(c.join_wifi("Home", "x").is_err());
    let sent = c.into_inner().frames_handled;
    let mut c = Client::new(
        SimDevice::from_browse(include_str!("../../../../tests/fixtures/pro_tree.txt")).unwrap(),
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
    let fx = include_str!("../../../../tests/fixtures/pro_tree.txt");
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
const FX: &str = include_str!("../../../../tests/fixtures/pro_tree.txt");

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

/// The simulated pedal. It goes through `Swallow` (which answers everything normally unless told otherwise) so
/// that the success and the failure tests of a generic client method run the same instantiation of it.
fn sim_client() -> (Client<Swallow>, Tree) {
    Swallow::client("\u{0}", None)
}

#[test]
fn store_preset_validates_before_sending() {
    let (mut c, mut t) = sim_client();
    let before = c.transport.inner.frames_handled;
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
    assert_eq!(c.transport.inner.frames_handled, before);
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
    let sent = c.transport.inner.frames_handled;
    assert!(c.delete_preset(&mut t, 2).is_err());
    assert!(c.delete_preset(&mut t, 9999).is_err());
    assert_eq!(c.transport.inner.frames_handled, sent);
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
    let sent = c.transport.inner.frames_handled;
    assert!(c.new_preset(&mut t, "", None).is_err());
    assert!(c
        .new_preset(&mut t, "standard clean stereo - cr", None)
        .is_err());
    assert!(c.new_preset(&mut t, "X", Some(0)).is_err());
    assert_eq!(c.transport.inner.frames_handled, sent);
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
        .position(|n| Some(n.as_str()) == t.get("root\\app\\preset").and_then(|n| n.value.as_str()))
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
    let before = c.transport.inner.frames_handled;
    for (k, v) in [
        ("root\\app\\gate", "root\\app\\gate\\threshold"),
        (ctl, "root\\app\\gate\\on_off"),
        (ctl, "root\\sys\\key"),
        (ctl, "root\\nope"),
    ] {
        assert!(c.assign_knob(&mut t, k, v).is_err(), "{k} {v}");
    }
    assert_eq!(c.transport.inner.frames_handled, before);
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
    let send = |c: &mut Client<Swallow>, t: &mut Tree, cc, v| {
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
    let before = c.transport.inner.frames_handled;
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
    assert_eq!(c.transport.inner.frames_handled, before);
}

#[test]
fn midi_messages_are_checked_then_act_like_the_pedal_would() {
    let (mut c, mut t) = sim_client();
    let before = c.transport.inner.frames_handled;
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
    assert_eq!(c.transport.inner.frames_handled, before);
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
        SimDevice::from_browse(include_str!("../../../../tests/fixtures/pro_tree.txt")).unwrap();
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
        SimDevice::from_browse(include_str!("../../../../tests/fixtures/pro_tree.txt")).unwrap();
    let mut c = Client::new(Lagging {
        inner: sim,
        held: None,
    });
    let mut t = c.browse("root").unwrap();
    let (slot, _) = c.store_preset(&mut t, "Slow One", None).unwrap();
    assert_eq!(preset_names(&t)[slot], "Slow One");
    assert_eq!(t.get("root\\app\\preset").unwrap().value, "Slow One");
}

/// Answers like the simulator, except for requests containing `matching`: those get `answer`, or the request
/// echoed back (which is what the real pedal does before it acts) when `None`.
struct Swallow {
    inner: SimDevice,
    matching: &'static str,
    answer: Option<&'static str>,
}
impl Swallow {
    fn client(matching: &'static str, answer: Option<&'static str>) -> (Client<Swallow>, Tree) {
        let mut c = Client::new(Swallow {
            inner: SimDevice::from_browse(FX).unwrap(),
            matching: "\u{0}",
            answer,
        });
        let t = c.browse("root").unwrap();
        c.transport.matching = matching; // only after the tree has been read
        (c, t)
    }
}
impl Transport for Swallow {
    fn request(&mut self, lines: &[String]) -> Result<String> {
        if lines.iter().any(|l| l.contains(self.matching)) {
            return Ok(self.answer.map_or_else(|| lines.join("\r\n"), String::from));
        }
        self.inner.request(lines)
    }
}

#[test]
fn a_pedal_that_never_acts_on_a_move_save_or_delete_is_reported_after_looking_again() {
    let (mut c, mut t) = Swallow::client("dmove", None);
    let e = c.move_preset(&mut t, 0, 1).unwrap_err().to_string();
    assert!(e.contains("did not reorder"), "{e}");

    let (mut c, mut t) = Swallow::client("\"save\"", None);
    let e = c
        .store_preset(&mut t, "Never", None)
        .unwrap_err()
        .to_string();
    assert!(e.contains("did not store"), "{e}");
    // a new preset blanks the working sound first, and says so when the store then fails
    let e = c.new_preset(&mut t, "Never", None).unwrap_err().to_string();
    assert!(e.contains("was blanked"), "{e}");

    let (mut c, mut t) = Swallow::client("dwrite", None);
    let e = c.delete_preset(&mut t, 1).unwrap_err().to_string();
    assert!(e.contains("did not delete"), "{e}");
}

#[test]
fn a_preset_that_is_listed_but_not_the_active_one_is_not_taken_as_stored() {
    // the list shows the new name, but reading the active preset gives another
    let (mut c, mut t) = Swallow::client(
        "read root\\app\\preset",
        Some("root\\app\\preset:{\"value\":\"Other\"}"),
    );
    let e = c
        .store_preset(&mut t, "Wrong", None)
        .unwrap_err()
        .to_string();
    assert!(e.contains("did not store"), "{e}");
    assert!(preset_names(&t).iter().any(|p| p == "Wrong"));
}

#[test]
fn storing_needs_a_free_slot() {
    let (mut c, mut t) = sim_client();
    let full: Vec<Value> = (0..preset_names(&t).len())
        .map(|i| Value::from(format!("P{i}")))
        .collect();
    t.set_value("root\\presets", Value::Array(full));
    let e = c
        .store_preset(&mut t, "One more", None)
        .unwrap_err()
        .to_string();
    assert!(e.contains("every preset slot is in use"), "{e}");
}

fn ir_click() -> Vec<u8> {
    let samples: Vec<f32> = (0..3000)
        .map(|i| 0.5 * (-(i as f32) / 300.0).exp())
        .collect();
    crate::irfile::tests::wav(48_000, 1, &samples, true)
}

fn free_ir_slot(t: &Tree) -> usize {
    t.strings(crate::irfile::IR_LIST)
        .unwrap()
        .iter()
        .position(String::is_empty)
        .unwrap()
}

#[test]
fn an_ir_upload_is_refused_before_sending_and_reports_a_pedal_that_does_not_take_it() {
    // no IR list, no slot, a taken name: nothing is sent
    let (mut c, _) = sim_client();
    let mut empty = Tree::default();
    let e = c.upload_ir(&mut empty, 0, "X", &ir_click()).unwrap_err();
    assert!(e.to_string().contains("no IR list"), "{e}");
    let (mut c, mut t) = sim_client();
    let slot = free_ir_slot(&t);
    let e = c.upload_ir(&mut t, 9999, "X", &ir_click()).unwrap_err();
    assert!(e.to_string().contains("no IR slot"), "{e}");
    c.upload_ir(&mut t, slot, "Taken Name", &ir_click())
        .unwrap();
    let e = c
        .upload_ir(&mut t, slot + 1, "taken name", &ir_click())
        .unwrap_err();
    assert!(e.to_string().contains("already an IR called"), "{e}");

    // a pedal that answers a chunk with something else
    let (mut c, mut t) = Swallow::client("dwrite", Some("{}"));
    let slot = free_ir_slot(&t);
    let e = c.upload_ir(&mut t, slot, "Nack", &ir_click()).unwrap_err();
    assert!(e.to_string().contains("did not acknowledge chunk 0"), "{e}");

    // chunks echoed (acknowledged) but the list never shows the name
    let (mut c, mut t) = Swallow::client("dwrite", None);
    let slot = free_ir_slot(&t);
    let e = c.upload_ir(&mut t, slot, "Ghost", &ir_click()).unwrap_err();
    assert!(e.to_string().contains("does not list it"), "{e}");
}

fn model_err<T: Transport>(
    c: &mut Client<T>,
    t: &mut Tree,
    list: &str,
    slot: usize,
    name: &str,
    nam: &[u8],
) -> String {
    c.upload_model_with(t, list, slot, name, nam, &mut |_, _| {})
        .unwrap_err()
        .to_string()
}

#[test]
fn a_model_goes_into_an_empty_slot_of_the_chosen_list_and_bad_requests_send_nothing() {
    use crate::namfile::{NAM_AMP_LIST, NAM_DRIVE_LIST};
    let nam = br#"{"version":"0.5.4","weights":[0.1,0.2]}"#;
    let (mut c, mut t) = sim_client();
    let free = |t: &Tree, l: &str| {
        t.strings(l)
            .unwrap()
            .iter()
            .position(String::is_empty)
            .unwrap()
    };
    let (amp, drive) = (free(&t, NAM_AMP_LIST), free(&t, NAM_DRIVE_LIST));
    let mut seen = Vec::new();
    let changes = c
        .upload_model_with(&mut t, NAM_AMP_LIST, amp, "My Amp", nam, &mut |d, n| {
            seen.push((d, n))
        })
        .unwrap();
    assert!(!changes.is_empty());
    assert_eq!(t.strings(NAM_AMP_LIST).unwrap()[amp], "My Amp");
    assert_eq!(seen.first().unwrap().0, 0);
    assert!(seen.last().unwrap().0 == seen.last().unwrap().1 && seen.last().unwrap().1 >= 2);
    c.upload_model_with(
        &mut t,
        NAM_DRIVE_LIST,
        drive,
        "My Drive",
        nam,
        &mut |_, _| {},
    )
    .unwrap();
    assert_eq!(t.strings(NAM_DRIVE_LIST).unwrap()[drive], "My Drive");
    assert!(model_err(&mut c, &mut t, NAM_AMP_LIST, amp, "Other", nam).contains("already holds"));
    assert!(model_err(&mut c, &mut t, NAM_AMP_LIST, 9999, "Other", nam).contains("no model slot"));
    assert!(
        model_err(&mut c, &mut t, NAM_AMP_LIST, amp + 1, "my amp", nam)
            .contains("already a model called")
    );
    assert!(model_err(&mut c, &mut t, "root\\ir_list", 0, "X", nam).contains("amp or the drive"));
    assert!(model_err(&mut c, &mut t, NAM_AMP_LIST, amp + 1, "X", b"<html>").contains("not a NAM"));
    assert_eq!(t.strings(NAM_AMP_LIST).unwrap()[amp + 1], "");
}

#[test]
fn raw_requests_are_limited_to_read_and_browse_and_checked_for_control_characters() {
    let fx = include_str!("../../../../tests/fixtures/pro_tree.txt");
    let mut c = Client::new(SimDevice::from_browse(fx).unwrap());
    let r = c.request_raw("read root\\app\\preset").unwrap();
    assert!(r.contains("root\\app\\preset"), "{r}");
    assert!(c.request_raw("browse root\\sys").unwrap().contains("root"));
    for bad in ["write root\\app\\preset:{\"value\":\"x\"}", "list", ""] {
        assert!(
            matches!(c.request_raw(bad), Err(Error::Rejected(_))),
            "{bad}"
        );
    }
    let sent = c.into_inner().frames_handled;
    assert_eq!(sent, 2, "refused lines never reach the pedal");
    let mut c = Client::new(SimDevice::from_browse(fx).unwrap());
    // a second command smuggled in after a line break is refused too
    assert!(matches!(
        c.request_raw("read root\nwrite root\\sys\\key"),
        Err(Error::Rejected(_))
    ));
    assert_eq!(c.into_inner().frames_handled, 0);
}

#[test]
fn list_probes_send_the_read_only_list_verb_with_or_without_a_number() {
    struct Echo(Vec<String>);
    impl Transport for Echo {
        fn request(&mut self, lines: &[String]) -> Result<String> {
            self.0.extend(lines.iter().cloned());
            Ok("ok".into())
        }
    }
    let mut c = Client::new(Echo(vec![]));
    assert_eq!(c.list_raw(None).unwrap(), "ok");
    c.list_raw(Some(7)).unwrap();
    assert_eq!(c.into_inner().0, ["list", "list 7"]);
}

#[test]
fn several_writes_go_in_one_frame_and_each_is_checked_and_recorded() {
    let fx = include_str!("../../../../tests/fixtures/pro_tree.txt");
    let mut c = Client::new(SimDevice::from_browse(fx).unwrap());
    let mut t = c.browse("root").unwrap();
    let before = c.transport.frames_handled;
    let items = vec![
        ("root\\app\\delay\\fdbk".to_string(), Value::from(33.0)),
        ("root\\app\\gate\\on_off".to_string(), Value::from("ON")),
        ("root\\app\\nope\\x".to_string(), Value::from(1.0)), // unknown: refused before sending
        ("root\\app\\delay\\fdbk".to_string(), Value::from(50.0)), // twice in one batch
        ("root\\sys\\key".to_string(), Value::from("x")),     // protected
    ];
    let r = c.write_many_checked(&mut t, &items).unwrap();
    assert_eq!(c.transport.frames_handled, before + 1, "one frame for all");
    assert_eq!(r[0].as_ref().unwrap().as_f64(), Some(33.0));
    assert_eq!(r[1].as_ref().unwrap(), "ON");
    assert!(r[2].is_err());
    assert!(matches!(&r[3], Err(Error::Rejected(m)) if m.contains("twice")));
    assert!(matches!(r[4], Err(Error::Rejected(_))));
    assert_eq!(
        t.get("root\\app\\delay\\fdbk").unwrap().value.as_f64(),
        Some(33.0)
    );
    // the pedal (here the simulator) holds what was recorded
    assert_eq!(
        c.read_value("root\\app\\delay\\fdbk").unwrap().as_f64(),
        Some(33.0)
    );
}

#[test]
fn a_batch_of_nothing_valid_sends_nothing_and_a_long_one_is_split_into_frames() {
    let fx = include_str!("../../../../tests/fixtures/pro_tree.txt");
    let mut c = Client::new(SimDevice::from_browse(fx).unwrap());
    let mut t = c.browse("root").unwrap();
    let browsed = c.transport.frames_handled;
    let bad = vec![("root\\sys\\key".to_string(), Value::from("x"))];
    assert!(c.write_many_checked(&mut t, &bad).unwrap()[0].is_err());
    assert!(c.write_many_checked(&mut t, &[]).unwrap().is_empty());
    assert_eq!(c.transport.frames_handled, browsed);
    // more parameters than one frame holds: every one is still written
    let floats: Vec<String> = t
        .iter()
        .filter(|n| {
            n.path.starts_with("root\\app\\")
                && matches!(n.kind, crate::node::Kind::Float { .. })
                && !n.is_read_only()
        })
        .map(|n| n.path.clone())
        .take(MAX_BATCH + 4)
        .collect();
    assert_eq!(floats.len(), MAX_BATCH + 4);
    let items: Vec<(String, Value)> = floats
        .iter()
        .map(|p| {
            let Some(crate::node::Kind::Float { min, .. }) = t.get(p).map(|n| n.kind.clone())
            else {
                unreachable!()
            };
            (p.clone(), Value::from(min))
        })
        .collect();
    let r = c.write_many_checked(&mut t, &items).unwrap();
    assert!(r.iter().all(|x| x.is_ok()), "{r:?}");
    assert_eq!(c.transport.frames_handled, browsed + 2);
}

#[test]
fn an_unanswered_or_refused_line_in_a_batch_fails_only_that_item() {
    let fx = include_str!("../../../../tests/fixtures/pro_tree.txt");
    let mut t = Client::new(SimDevice::from_browse(fx).unwrap())
        .browse("root")
        .unwrap();
    let reply =
        "root\\app\\gate\\on_off:{\"value\":\"ON\"}\r\nroot\\app\\delay\\fdbk:{\"error\":\"no\"}";
    let mut c = Client::new(Canned(reply.into()));
    let items = vec![
        ("root\\app\\gate\\on_off".to_string(), Value::from("ON")),
        ("root\\app\\delay\\fdbk".to_string(), Value::from(10.0)),
        ("root\\app\\reverb\\mix".to_string(), Value::from(0.5)),
    ];
    let r = c.write_many_checked(&mut t, &items).unwrap();
    assert_eq!(r[0].as_ref().unwrap(), "ON");
    assert!(matches!(&r[1], Err(Error::Protocol(m)) if m.contains("device error")));
    assert!(matches!(&r[2], Err(Error::NotFound(_))));
    // a refused or missing line does not change the recorded value
    assert_ne!(
        t.get("root\\app\\delay\\fdbk").unwrap().value.as_f64(),
        Some(10.0)
    );
}

#[test]
fn several_reads_are_one_frame_and_a_glued_reply_is_understood() {
    let fx = include_str!("../../../../tests/fixtures/pro_tree.txt");
    let mut c = Client::new(SimDevice::from_browse(fx).unwrap());
    let mut t = c.browse("root").unwrap();
    let before = c.transport.frames_handled;
    let paths: Vec<String> = [
        "root\\app\\delay\\fdbk",
        "root\\app\\nope\\x",
        "root\\app\\reverb\\mix",
    ]
    .map(String::from)
    .to_vec();
    let v = c.read_values(&paths).unwrap();
    assert_eq!(c.transport.frames_handled, before + 1);
    assert!(v[0].is_some() && v[1].is_none() && v[2].is_some());
    assert_eq!(v[0].as_ref(), Some(&t.get(&paths[0]).unwrap().value));
    // refresh several paths: only what differs is reported, in one frame
    c.write("root\\app\\delay\\fdbk", &Value::from(77.0))
        .unwrap();
    let before = c.transport.frames_handled;
    let ch = c.refresh_paths_changes(&mut t, &paths).unwrap();
    assert_eq!(c.transport.frames_handled, before + 1);
    assert_eq!(ch.len(), 1);
    assert_eq!(ch[0].0, paths[0]);
    // the pedal runs read answers together with no CRLF: every one still counts
    let glued = "root\\app\\delay\\fdbk:{\"value\":12.5}root\\app\\reverb\\mix:{\"value\":0.5}";
    let mut c = Client::new(Canned(glued.into()));
    let v = c
        .read_values(
            &paths[..1]
                .iter()
                .chain(&paths[2..])
                .cloned()
                .collect::<Vec<_>>(),
        )
        .unwrap();
    assert_eq!(v[0].as_ref().and_then(Value::as_f64), Some(12.5));
    assert_eq!(v[1].as_ref().and_then(Value::as_f64), Some(0.5));
    let ch = c
        .refresh_paths_changes(&mut t, &[paths[0].clone(), paths[2].clone()])
        .unwrap();
    assert_eq!(ch.len(), 2, "{ch:?}");
    // control characters in a path never reach the transport
    assert!(c.read_values(&["root\r\nwrite x".into()]).is_err());
}

#[test]
fn info_reads_name_version_and_id_in_one_frame() {
    let fx = include_str!("../../../../tests/fixtures/pro_tree.txt");
    let mut c = Client::new(SimDevice::from_browse(fx).unwrap());
    let n = c.transport.frames_handled;
    let i = c.info().unwrap();
    assert_eq!(c.transport.frames_handled, n + 1);
    assert!(!i.name.is_empty() && !i.version.is_empty());
}
