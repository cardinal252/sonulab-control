//! End-to-end tests of the client against the simulator, using a sanitised capture
//! of the real unit's tree (tests/fixtures/pro_tree.txt, 635 nodes).

use serde_json::json;
use stomp_core::{Chain, Client, Kind, SimDevice, Tree};

const FIXTURE: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

fn client() -> Client<SimDevice> {
    Client::new(SimDevice::from_browse(FIXTURE).unwrap())
}

#[test]
fn fixture_parses_completely() {
    let t = Tree::from_browse(FIXTURE).unwrap();
    assert_eq!(t.len(), 635);
    assert!(t.get("root\\app\\preset").is_some());
    let kinds = |f: fn(&Kind) -> bool| t.iter().filter(|n| f(&n.kind)).count();
    assert_eq!(kinds(|k| matches!(k, Kind::Float { .. })), 318);
    assert_eq!(kinds(|k| matches!(k, Kind::Enum { .. })), 139);
    assert_eq!(kinds(|k| matches!(k, Kind::Item { .. })), 135);
}

#[test]
fn preset_list_has_sixty_slots() {
    let t = Tree::from_browse(FIXTURE).unwrap();
    let n = t.get("root\\presets").unwrap();
    assert!(matches!(
        &n.kind,
        Kind::List {
            count: 60,
            chunk: 128,
            ..
        }
    ));
    let names = n.value.as_array().unwrap();
    assert_eq!(names.len(), 60);
    assert_eq!(names[0], "Standard Clean Stereo - CR");
}

#[test]
fn info_reads_identity_and_fixture_is_sanitised() {
    let info = client().info().unwrap();
    assert_eq!(info.name, "StompStation PRO");
    assert_eq!(info.version, "2.2.4");
    assert_eq!(info.id, "0".repeat(28));
    assert!(!FIXTURE.contains("1ceb0555"));
}

#[test]
fn browse_subtree_matches_children_structure() {
    let mut c = client();
    let sys = c.browse("root\\sys").unwrap();
    assert_eq!(sys.get("root\\sys").unwrap().desc, "System");
    assert!(sys
        .children("root\\sys")
        .iter()
        .any(|n| n.name() == "_name"));
    assert!(sys.len() < 40);
}

#[test]
fn float_write_is_validated_against_min_max() {
    let mut c = client();
    let p = "root\\usb\\_volume"; // read-only (leading underscore) -> unchanged
    let before = c.read_value(p).unwrap();
    assert_eq!(c.write(p, &json!(-5.0)).unwrap(), before);

    let t = c.browse("root\\app").unwrap();
    let node = t
        .iter()
        .find(|n| matches!(&n.kind, Kind::Float { .. }) && !n.is_read_only())
        .expect("a writable float")
        .clone();
    let Kind::Float { min, max, .. } = node.kind else {
        unreachable!()
    };
    let mid = (min + max) / 2.0;
    assert_eq!(c.write(&node.path, &json!(mid)).unwrap(), json!(mid));
    // out of range -> rejected, value stays
    assert_eq!(
        c.write(&node.path, &json!(max + 100.0)).unwrap(),
        json!(mid)
    );
    assert_eq!(c.read_value(&node.path).unwrap(), json!(mid));
}

#[test]
fn enum_write_accepts_only_listed_options() {
    let mut c = client();
    let p = "root\\usb\\mode";
    assert_eq!(c.write(p, &json!("STANDARD")).unwrap(), json!("STANDARD"));
    assert_eq!(c.write(p, &json!("NOPE")).unwrap(), json!("STANDARD"));
}

#[test]
fn refresh_applies_changed_values_to_an_existing_tree() {
    let mut c = client();
    let mut tree = c.browse("root\\usb").unwrap();
    assert_eq!(tree.get("root\\usb\\mode").unwrap().value, json!("MONITOR"));
    c.write("root\\usb\\mode", &json!("STANDARD")).unwrap();
    assert_eq!(c.refresh(&mut tree, "root\\usb").unwrap(), 1);
    assert_eq!(
        tree.get("root\\usb\\mode").unwrap().value,
        json!("STANDARD")
    );
}

#[test]
fn multi_line_requests_get_one_line_each() {
    let mut dev = SimDevice::from_browse(FIXTURE).unwrap();
    let r = dev.handle_frame("read root\\sys\\_name\r\nread root\\sys\\_ver");
    let lines: Vec<_> = r.split("\r\n").collect();
    assert_eq!(lines.len(), 2);
    assert_eq!(
        lines[0],
        "root\\sys\\_name:{\"value\":\"StompStation PRO\"}"
    );
}

#[test]
fn refresh_changes_reports_paths_and_values_and_boxed_transport_works() {
    let boxed: Box<dyn stomp_core::Transport + Send> =
        Box::new(SimDevice::from_browse(FIXTURE).unwrap());
    let mut c = Client::new(boxed);
    let mut tree = c.browse("root\\usb").unwrap();
    assert!(c
        .refresh_changes(&mut tree, "root\\usb")
        .unwrap()
        .is_empty());
    c.write("root\\usb\\mode", &json!("STANDARD")).unwrap();
    let ch = c.refresh_changes(&mut tree, "root\\usb").unwrap();
    assert_eq!(ch, vec![("root\\usb\\mode".to_string(), json!("STANDARD"))]);
}

#[test]
fn write_checked_updates_tree_and_returns_device_value() {
    let mut c = client();
    let mut t = c.browse("root").unwrap();
    let p = "root\\app\\gate\\threshold";
    let Kind::Float { min, max, .. } = t.get(p).unwrap().kind else {
        panic!()
    };
    let mid = (min + max) / 2.0;
    assert_eq!(c.write_checked(&mut t, p, &json!(mid)).unwrap(), json!(mid));
    assert_eq!(t.get(p).unwrap().value, json!(mid));
    assert_eq!(c.read_value(p).unwrap(), json!(mid));
    let on = "root\\app\\gate\\on_off";
    assert_eq!(
        c.write_checked(&mut t, on, &json!("ON")).unwrap(),
        json!("ON")
    );
}

#[test]
fn write_checked_sends_nothing_when_rejected() {
    let mut t = Tree::from_browse(FIXTURE).unwrap();
    let mut c = client();
    let cases = [
        ("root\\app\\gate\\threshold", json!(1e9)),
        ("root\\app\\gate\\threshold", json!("nan")),
        ("root\\usb\\_volume", json!(0)),
        ("root\\usb\\mode", json!("NOPE")),
        ("root\\sys\\_name", json!("x")),
        ("root\\presets", json!([])),
        ("root\\app\\router", json!([])),
        ("root\\missing", json!(1)),
    ];
    for (p, v) in cases {
        assert!(c.write_checked(&mut t, p, &v).is_err(), "{p}");
    }
    assert_eq!(
        c.into_inner().frames_handled,
        0,
        "rejected writes must not reach the device"
    );
}

#[test]
fn device_error_reply_is_an_error() {
    struct Err1;
    impl stomp_core::Transport for Err1 {
        fn request(&mut self, _: &[String]) -> stomp_core::Result<String> {
            Ok("root\\x:{\"error\":\"denied\"}".into())
        }
    }
    let mut c = Client::new(Err1);
    assert!(matches!(
        c.write("root\\x", &json!(1)),
        Err(stomp_core::Error::Protocol(_))
    ));
    // a reply that omits the node is NotFound
    struct Empty;
    impl stomp_core::Transport for Empty {
        fn request(&mut self, _: &[String]) -> stomp_core::Result<String> {
            Ok(String::new())
        }
    }
    assert!(matches!(
        Client::new(Empty).write("root\\x", &json!(1)),
        Err(stomp_core::Error::NotFound(_))
    ));
}

#[test]
fn sim_ignores_writes_to_protected_nodes() {
    let mut dev = SimDevice::from_browse(FIXTURE).unwrap();
    let before = dev.tree().get("root\\sys\\_name").unwrap().value.clone();
    let r = dev.handle_frame("write root\\sys\\_name:{\"value\":\"x\"}");
    assert_eq!(r, "root\\sys\\_name:{\"value\":\"StompStation PRO\"}");
    assert_eq!(dev.tree().get("root\\sys\\_name").unwrap().value, before);
    // a writable-looking node under root\sys, if any, is also untouched
    for n in dev
        .tree()
        .iter()
        // the Wi-Fi settings are the one deliberate exception (see `joining_wifi_...` in client.rs)
        .filter(|n| n.path.starts_with("root\\sys\\") && !n.path.starts_with("root\\sys\\wifi\\"))
        .map(|n| (n.path.clone(), n.value.clone()))
        .collect::<Vec<_>>()
    {
        dev.handle_frame(&format!("write {}:{{\"value\":\"zzz\"}}", n.0));
        assert_eq!(dev.tree().get(&n.0).unwrap().value, n.1, "{}", n.0);
    }
}

fn setup() -> (Client<SimDevice>, Tree) {
    let mut c = client();
    let t = c.browse("root").unwrap();
    (c, t)
}

#[test]
fn select_preset_reloads_app_values_and_reports_changes() {
    let (mut c, mut t) = setup();
    let ch = c.select_preset(&mut t, "Arena Rock Stereo - CR").unwrap();
    assert!(ch.iter().any(|(p, _)| p == "root\\app\\preset"));
    assert!(ch.iter().any(|(p, _)| p == "root\\app\\router"));
    assert_eq!(
        t.get("root\\app\\preset").unwrap().value,
        json!("Arena Rock Stereo - CR")
    );
    // back to the first preset restores the captured state
    c.select_preset(&mut t, "Standard Clean Stereo - CR")
        .unwrap();
    let original = Tree::from_browse(FIXTURE).unwrap();
    for n in original.subtree("root\\app") {
        assert_eq!(t.get(&n.path).unwrap().value, n.value, "{}", n.path);
    }
}

#[test]
fn select_preset_rejects_unknown_names_without_sending() {
    let (mut c, mut t) = setup();
    assert!(c.select_preset(&mut t, "No Such Preset").is_err());
    assert!(c.select_preset(&mut t, "").is_err());
    assert_eq!(c.into_inner().frames_handled, 1, "only the setup browse");
}

#[test]
fn set_chain_moves_a_block_and_the_device_reports_it() {
    let (mut c, mut t) = setup();
    let new = Chain::from_tree(&t).unwrap().moved(8, 4).unwrap();
    let ch = c.set_chain(&mut t, &new.to_value()).unwrap();
    assert_eq!(ch, vec![("root\\app\\router".to_string(), new.to_value())]);
    assert_eq!(Chain::from_tree(&t).unwrap(), new);
    assert_eq!(c.read_value("root\\app\\router").unwrap(), new.to_value());
}

#[test]
fn set_chain_rejects_bad_lists_before_sending() {
    let (mut c, mut t) = setup();
    let base = Chain::from_tree(&t).unwrap();
    let mut dup = base.clone();
    dup.slots[9] = "root\\app\\gate".into();
    let mut locked = base.clone();
    locked.slots.swap(6, 7);
    for v in [dup.to_value(), locked.to_value(), json!([[]])] {
        assert!(c.set_chain(&mut t, &v).is_err());
    }
    assert_eq!(c.into_inner().frames_handled, 1, "only the setup browse");
}

#[test]
fn sim_enforces_router_rules_itself() {
    let mut dev = SimDevice::from_browse(FIXTURE).unwrap();
    let base = Chain::from_tree(dev.tree()).unwrap();
    let mut locked = base.clone();
    locked.slots.swap(6, 7);
    let line = format!(
        "write root\\app\\router:{}",
        json!({ "value": locked.to_value() })
    );
    dev.handle_frame(&line);
    assert_eq!(Chain::from_tree(dev.tree()).unwrap(), base);
}

#[test]
fn sim_echoes_then_reverts_a_write_moving_a_fixed_slot() {
    // The real pedal acknowledges such a write but keeps the old order: an echo proves nothing.
    let (mut c, mut t) = setup();
    let base = Chain::from_tree(&t).unwrap();
    let mut moved = base.clone();
    moved.slots.swap(6, 7); // slot 6 is the fixed amp
    let echoed = c.write("root\\app\\router", &moved.to_value()).unwrap();
    assert_eq!(echoed, moved.to_value(), "the echo claims it was accepted");
    let held = c.confirm_chain(&mut t).unwrap();
    assert_eq!(
        held,
        vec![("root\\app\\router".to_string(), base.to_value())]
    );
    assert_eq!(
        Chain::from_tree(&t).unwrap(),
        base,
        "the tree follows the device, not the echo"
    );
    for fixed in [6, 11, 12] {
        assert!(base.fixed[fixed]);
    }
}

#[test]
fn save_preset_requires_a_selection_and_reaches_the_sim() {
    let (mut c, t) = setup();
    c.save_preset(&t).unwrap();
    assert_eq!(c.into_inner().saves, 1);
}

#[test]
fn dmove_reorders_presets_in_the_simulator_only() {
    let (mut c, mut t) = setup();
    let first = t.get("root\\presets").unwrap().value[0].clone();
    c.move_preset(&mut t, 0, 2).unwrap();
    assert_eq!(t.get("root\\presets").unwrap().value[2], first);
    assert!(c.move_preset(&mut t, 0, 99).is_err());
}

#[test]
fn select_model_writes_by_name_and_rejects_bad_names_before_sending() {
    let (mut c, mut t) = setup();
    let p = "root\\app\\amp\\model";
    let ch = c.select_model(&mut t, p, "CR - Cali").unwrap();
    assert_eq!(ch, vec![(p.to_string(), json!("CR - Cali"))]);
    assert_eq!(c.read_value(p).unwrap(), json!("CR - Cali"));
    let frames = {
        for (path, name) in [
            (p, "Nope"),
            (p, ""),
            ("root\\app\\preset", "Ambient Clean - CR"),
            ("root\\app\\amp\\gain", "x"),
        ] {
            assert!(c.select_model(&mut t, path, name).is_err());
        }
        c.into_inner().frames_handled
    };
    assert_eq!(
        frames, 3,
        "browse + write + read only; rejected ones never sent"
    );
}

#[test]
fn sim_ignores_model_writes_it_would_not_accept() {
    let mut dev = SimDevice::from_browse(FIXTURE).unwrap();
    dev.handle_frame("write root\\app\\drive\\model:{\"value\":\"CR - Cali\"}"); // an amp, not a drive
    assert_eq!(
        dev.tree().get("root\\app\\drive\\model").unwrap().value,
        json!("CR - MT Zone")
    );
}

#[test]
fn tuner_power_and_reference_are_plain_echoed_writes() {
    let mut c = client();
    let mut t = c.browse("root").unwrap();
    // power: on, then off, each echoed
    let on = c
        .write_checked(&mut t, "root\\settings\\tuner\\on_off", &json!("ON"))
        .unwrap();
    assert_eq!(on, json!("ON"));
    // reference is an enum *string*, stepping by neighbouring option
    let r = c
        .write_checked(&mut t, "root\\settings\\tuner\\tuner\\ref", &json!("438"))
        .unwrap();
    assert_eq!(r, json!("438"));
    // a number, or a value not in the options, is refused before anything is sent
    assert!(c
        .write_checked(&mut t, "root\\settings\\tuner\\tuner\\ref", &json!(438))
        .is_err());
    assert!(c
        .write_checked(&mut t, "root\\settings\\tuner\\tuner\\ref", &json!("439"))
        .is_err());
    // read-only live values cannot be written
    assert!(c
        .write_checked(&mut t, "root\\settings\\tuner\\tuner\\_freq", &json!(440.0))
        .is_err());
    assert!(c
        .write_checked(&mut t, "root\\settings\\tuner\\tuner\\lvl", &json!(-10.0))
        .is_err());
    let off = c
        .write_checked(&mut t, "root\\settings\\tuner\\on_off", &json!("OFF"))
        .unwrap();
    assert_eq!(off, json!("OFF"));
    // the poll the tuner view uses is a plain read of the tuner folder
    assert!(c.refresh_changes(&mut t, "root\\settings\\tuner").is_ok());
}

/// A 48 kHz mono float WAV of a decaying click, `n` samples long.
fn ir_wav(rate: u32, channels: u16, n: usize) -> Vec<u8> {
    let data: Vec<u8> = (0..n)
        .flat_map(|i| (0.5 * (-(i as f32) / 300.0).exp()).to_le_bytes())
        .collect();
    let mut b = b"RIFF".to_vec();
    b.extend((36 + data.len() as u32).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16u32.to_le_bytes());
    b.extend(3u16.to_le_bytes());
    b.extend(channels.to_le_bytes());
    b.extend(rate.to_le_bytes());
    b.extend((rate * u32::from(channels) * 4).to_le_bytes());
    b.extend((channels * 4).to_le_bytes());
    b.extend(32u16.to_le_bytes());
    b.extend(b"data");
    b.extend((data.len() as u32).to_le_bytes());
    b.extend(data);
    b
}

fn ir_names(t: &Tree) -> Vec<String> {
    t.get("root\\ir_list")
        .unwrap()
        .value
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap_or("").to_string())
        .collect()
}

#[test]
fn an_ir_is_uploaded_into_an_empty_slot_and_listed() {
    let mut c = client();
    let mut t = c.browse("root").unwrap();
    let names = ir_names(&t);
    let slot = names
        .iter()
        .position(String::is_empty)
        .expect("an empty IR slot");
    let before = names.iter().filter(|n| !n.is_empty()).count();
    let ch = c
        .upload_ir(&mut t, slot, "My Test IR", &ir_wav(48_000, 1, 3000))
        .unwrap();
    assert!(ch.iter().any(|(p, _)| p == "root\\ir_list"));
    let after = ir_names(&t);
    assert_eq!(after[slot], "My Test IR");
    assert_eq!(after.iter().filter(|n| !n.is_empty()).count(), before + 1);
}

#[test]
fn an_ir_upload_reports_each_chunk_as_it_is_acknowledged() {
    let mut c = client();
    let mut t = c.browse("root").unwrap();
    let slot = ir_names(&t).iter().position(String::is_empty).unwrap();
    let mut seen = Vec::new();
    c.upload_ir_with(
        &mut t,
        slot,
        "Progress IR",
        &ir_wav(48_000, 1, 3000),
        &mut |done, total| seen.push((done, total)),
    )
    .unwrap();
    let total = seen[0].1;
    assert_eq!(seen[0], (0, total), "starts at zero");
    assert_eq!(*seen.last().unwrap(), (total, total), "ends complete");
    assert!(
        seen.windows(2).all(|w| w[1].0 == w[0].0 + 1),
        "one step per chunk"
    );
    // a refused upload reports nothing
    let mut none = 0;
    let taken = ir_names(&t).iter().position(|n| !n.is_empty()).unwrap();
    assert!(c
        .upload_ir_with(&mut t, taken, "X", &ir_wav(48_000, 1, 3000), &mut |_, _| {
            none += 1
        })
        .is_err());
    assert_eq!(none, 0);
}

#[test]
fn an_ir_upload_that_is_refused_changes_nothing() {
    let mut c = client();
    let mut t = c.browse("root").unwrap();
    let names = ir_names(&t);
    let empty = names.iter().position(String::is_empty).unwrap();
    let taken = names.iter().position(|n| !n.is_empty()).unwrap();
    let good = ir_wav(48_000, 1, 3000);
    let upper = names[taken].to_uppercase();
    let cases: Vec<(usize, &str, Vec<u8>, &str)> = vec![
        (taken, "Fresh", good.clone(), "already holds"),
        (500, "Fresh", good.clone(), "no IR slot"),
        (empty, "", good.clone(), "plain characters"),
        (empty, &names[taken], good.clone(), "already an IR called"),
        (empty, &upper, good.clone(), "already an IR called"),
        (empty, "Fresh", ir_wav(44_100, 1, 3000), "48 kHz"),
        (empty, "Fresh", ir_wav(48_000, 2, 3000), "2 channels"),
        (empty, "Fresh", ir_wav(48_000, 1, 100), "100 samples"),
        (empty, "Fresh", b"not a wav".to_vec(), "not a WAV"),
    ];
    for (slot, name, wav, want) in cases {
        let e = c
            .upload_ir(&mut t, slot, name, &wav)
            .unwrap_err()
            .to_string();
        assert!(e.contains(want), "{name}: {e}");
    }
    assert_eq!(ir_names(&t), names);
    // the pedal's own list is untouched too, not just the local copy
    assert_eq!(ir_names(&c.browse("root").unwrap()), names);
}
