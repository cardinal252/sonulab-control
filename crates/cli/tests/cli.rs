//! Drives the real `stompctl` binary against a simulated pedal served over loopback TCP
//! (`--wifi HOST:PORT`), so no hardware is needed.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Command, Output};
use stomp_core::SimDevice;

const FIXTURE: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

/// Serve a fresh simulated pedal to every connection on a free loopback port.
fn serve() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    std::thread::spawn(move || {
        for s in listener.incoming().flatten() {
            std::thread::spawn(move || handle(s));
        }
    });
    addr
}

fn handle(mut s: std::net::TcpStream) {
    let mut dev = SimDevice::from_browse(FIXTURE).unwrap();
    let (mut pending, mut buf) = (Vec::new(), [0u8; 4096]);
    loop {
        let Ok(k) = s.read(&mut buf) else { return };
        if k == 0 {
            return;
        }
        pending.extend_from_slice(&buf[..k]);
        while let Some(i) = pending.iter().position(|&b| b == 0) {
            let req: Vec<u8> = pending.drain(..=i).collect();
            let mut out = dev
                .handle_frame(&String::from_utf8_lossy(&req[..i]))
                .into_bytes();
            out.push(0);
            if s.write_all(&out).is_err() {
                return;
            }
        }
    }
}

fn ctl(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_stompctl"))
        .args(args)
        .output()
        .unwrap()
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

#[test]
fn info_masks_the_device_id() {
    let addr = serve();
    let o = ctl(&["--wifi", &addr, "info"]);
    assert!(o.status.success());
    let out = text(&o.stdout);
    assert!(out.starts_with("StompStation PRO fw "), "{out}");
    assert!(out.contains("id …"), "{out}");
}

#[test]
fn presets_tree_read_and_browse_print_the_device_state() {
    let addr = serve();
    let presets = text(&ctl(&["--wifi", &addr, "presets"]).stdout);
    assert!(presets.starts_with("01 "), "{presets}");

    let tree = text(&ctl(&["--wifi", &addr, "tree"]).stdout);
    assert!(tree.lines().count() > 10, "{tree}");
    // a root with a float value prints its unit; paths are indented relative to the root
    let sub = text(&ctl(&["--wifi", &addr, "tree", "root\\app\\gate"]).stdout);
    assert!(sub.contains("threshold"), "{sub}");

    let read = text(&ctl(&["--wifi", &addr, "read", "root\\app\\gate\\on_off"]).stdout);
    assert!(
        read.trim() == "\"OFF\"" || read.trim() == "\"ON\"",
        "{read}"
    );

    let browse = text(&ctl(&["--wifi", &addr, "browse", "root\\app\\gate"]).stdout);
    assert!(browse.contains("root\\app\\gate\\on_off"), "{browse}");
}

#[test]
fn long_tree_values_are_truncated() {
    let addr = serve();
    let tree = text(&ctl(&["--wifi", &addr, "tree", "root\\presets"]).stdout);
    assert!(tree.contains('…'), "{tree}");
}

#[test]
fn writes_need_the_flag_and_pass_the_hardware_policy() {
    let addr = serve();
    let w = ["--wifi", &addr];
    let gate = "root\\app\\gate\\on_off";

    let o = ctl(&[w[0], w[1], "write", gate, "\"ON\""]);
    assert_eq!(o.status.code(), Some(3));
    assert!(text(&o.stderr).contains("--allow-write"));

    let o = ctl(&[w[0], w[1], "--allow-write", "write", gate, "\"ON\""]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    assert_eq!(text(&o.stdout).trim(), "\"ON\"");

    // never on a protected path, whatever the flags say
    let o = ctl(&[
        w[0],
        w[1],
        "--allow-write",
        "write",
        "root\\sys\\key",
        "\"x\"",
    ]);
    assert_eq!(o.status.code(), Some(3));
    assert!(text(&o.stderr).contains("refusing to write"));
}

#[test]
fn usage_and_errors_have_distinct_exit_codes() {
    let addr = serve();
    // no command, and an unknown command after a successful connect, print usage
    for args in [vec![], vec!["--wifi", addr.as_str(), "frobnicate"]] {
        let o = ctl(&args);
        assert_eq!(o.status.code(), Some(2), "{args:?}");
        assert!(text(&o.stderr).contains("usage: stompctl"));
    }
    // a device that cannot be reached is a plain error
    let o = ctl(&["--port", "/dev/does-not-exist", "info"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(text(&o.stderr).starts_with("error: "));
    let o = ctl(&["--wifi", "127.0.0.1:1", "info"]);
    assert_eq!(o.status.code(), Some(1));
}

#[test]
fn ports_lists_without_hardware() {
    // Whatever the OS reports (usually nothing matching a StompStation), it must not fail.
    assert!(ctl(&["ports"]).status.success());
}

#[test]
fn save_as_needs_both_flags_and_reports_the_slot_read_back_from_the_device() {
    let addr = serve();
    let w = ["--wifi", &addr];
    // nothing is sent without both flags
    for flags in [&[][..], &["--allow-write"][..], &["--experimental"][..]] {
        let mut a: Vec<&str> = w.to_vec();
        a.extend_from_slice(flags);
        a.extend_from_slice(&["save-as", "Test One"]);
        let o = ctl(&a);
        assert_eq!(o.status.code(), Some(3), "{flags:?}");
    }
    let o = ctl(&[
        "--wifi",
        &addr,
        "--allow-write",
        "--experimental",
        "save-as",
        "Test One",
    ]);
    let out = text(&o.stdout);
    assert!(o.status.success(), "{out} {}", text(&o.stderr));
    assert!(out.contains("stored \"Test One\""), "{out}");
    assert!(out.contains("-> \"Test One\""), "{out}");
    assert!(out.contains("active preset now: \"Test One\""), "{out}");
    // a name that is already in use is refused by the same validation as the app
    let o = ctl(&[
        "--wifi",
        &addr,
        "--allow-write",
        "--experimental",
        "save-as",
        "Ambient Clean - CR",
    ]);
    assert!(!o.status.success());
}

const EXP: [&str; 2] = ["--allow-write", "--experimental"];

#[test]
fn move_and_delete_preset_need_both_flags_and_numeric_slots() {
    let addr = serve();
    for cmd in [&["move-preset", "0", "1"][..], &["delete-preset", "0"][..]] {
        for flags in [&[][..], &["--allow-write"][..], &["--experimental"][..]] {
            let mut a = vec!["--wifi", addr.as_str()];
            a.extend_from_slice(flags);
            a.extend_from_slice(cmd);
            assert_eq!(ctl(&a).status.code(), Some(3), "{a:?}");
        }
    }
    for cmd in [
        &["move-preset", "x", "1"][..],
        &["move-preset", "0", "y"][..],
        &["delete-preset", "z"][..],
        &["save-as", "Name", "q"][..],
    ] {
        let mut a = vec!["--wifi", addr.as_str()];
        a.extend_from_slice(&EXP);
        a.extend_from_slice(cmd);
        let o = ctl(&a);
        assert_eq!(o.status.code(), Some(1), "{a:?} {}", text(&o.stderr));
        assert!(text(&o.stderr).contains("must be"), "{a:?}");
    }
}

#[test]
fn move_and_delete_preset_report_what_changed_on_the_simulated_pedal() {
    let addr = serve();
    let run = |cmd: &[&str]| {
        let mut a = vec!["--wifi", addr.as_str()];
        a.extend_from_slice(&EXP);
        a.extend_from_slice(cmd);
        ctl(&a)
    };
    // out-of-range slots are refused by the client, not silently ignored
    assert!(!run(&["move-preset", "0", "9999"]).status.success());
    assert!(!run(&["delete-preset", "9999"]).status.success());

    let o = run(&["move-preset", "3", "4"]);
    let out = text(&o.stdout);
    assert!(o.status.success(), "{out} {}", text(&o.stderr));
    assert!(out.contains("moved slot 3 to slot 4"), "{out}");

    let o = run(&["delete-preset", "3"]);
    let out = text(&o.stdout);
    assert!(o.status.success(), "{out} {}", text(&o.stderr));
    assert!(out.contains("slot 3 holds"), "{out}");
    assert!(out.contains("deleted: slot 3 is now"), "{out}");

    // save-as into an explicit empty slot
    let o = run(&["save-as", "Slot Thirty Six", "36"]);
    let out = text(&o.stdout);
    assert!(o.status.success(), "{out} {}", text(&o.stderr));
    assert!(out.contains("slot 36"), "{out}");
}

#[test]
fn ctl_assign_is_experimental_checked_and_reads_every_node_back() {
    let addr = serve();
    let run = |args: &[&str]| {
        let mut a = vec!["--wifi", addr.as_str()];
        a.extend_from_slice(args);
        ctl(&a)
    };
    let c3 = "root\\settings\\misc\\ctl3";
    let mix = "root\\app\\reverb\\mix";
    // refused without both flags, before anything is sent
    assert_eq!(
        run(&["ctl-assign", c3, "1", "41", mix]).status.code(),
        Some(3)
    );
    assert_eq!(
        run(&["--allow-write", "ctl-assign", c3, "1", "41", mix])
            .status
            .code(),
        Some(3)
    );
    // bad input is an error
    for bad in [
        &["ctl-assign", c3, "x", "41", mix][..],
        &["ctl-assign", c3, "1", "31", mix][..],
        &["ctl-assign", c3, "1", "41", "root\\sys\\key"][..],
        &["ctl-assign", "root\\app\\gate", "1", "41", mix][..],
    ] {
        let mut a = vec!["--allow-write", "--experimental"];
        a.extend_from_slice(bad);
        assert!(!run(&a).status.success(), "{bad:?}");
    }
    let o = run(&[
        "--allow-write",
        "--experimental",
        "ctl-assign",
        c3,
        "1",
        "41",
        mix,
        "10",
        "90",
    ]);
    let out = String::from_utf8_lossy(&o.stdout);
    assert!(
        o.status.success(),
        "{out} {}",
        String::from_utf8_lossy(&o.stderr)
    );
    assert!(out.contains("opt1_address = 41"), "{out}");
    assert!(
        out.contains("lnk1\\lnk = \"root\\\\app\\\\reverb\\\\mix\""),
        "{out}"
    );
    assert!(
        out.contains("lnk1\\min = 10") && out.contains("lnk1\\max = 90"),
        "{out}"
    );
}

#[test]
fn latency_times_checked_writes_and_restores_the_value() {
    let addr = serve();
    let p = "root\\app\\reverb\\mix";
    let before = text(&ctl(&["--wifi", &addr, "read", p]).stdout);
    assert_eq!(ctl(&["--wifi", &addr, "latency", p]).status.code(), Some(3));
    let o = ctl(&["--wifi", &addr, "--allow-write", "latency", p, "6"]);
    let out = text(&o.stdout);
    assert!(o.status.success(), "{out} {}", text(&o.stderr));
    assert!(out.contains("6 writes") && out.contains("median"), "{out}");
    assert_eq!(text(&ctl(&["--wifi", &addr, "read", p]).stdout), before);
}

#[test]
fn latency_rejects_bad_arguments_and_non_numbers_and_the_policy() {
    let addr = serve();
    let p = "root\\app\\reverb\\mix";
    let o = ctl(&["--wifi", &addr, "--allow-write", "latency", p, "many"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(text(&o.stderr).contains("N must be a number"));
    // a node that is not a number
    let o = ctl(&[
        "--wifi",
        &addr,
        "--allow-write",
        "latency",
        "root\\app\\gate\\on_off",
    ]);
    assert_eq!(o.status.code(), Some(1));
    assert!(
        text(&o.stderr).contains("is not a number"),
        "{}",
        text(&o.stderr)
    );
    // the hardware policy applies to the timing writes as to any other
    let o = ctl(&[
        "--wifi",
        &addr,
        "--allow-write",
        "latency",
        "root\\sys\\key",
    ]);
    assert_eq!(o.status.code(), Some(3));
    assert!(text(&o.stderr).contains("refusing to write"));
    // and so does a plain write
    let o = ctl(&[
        "--wifi",
        &addr,
        "--allow-write",
        "write",
        "root\\sys\\key",
        "1",
    ]);
    assert_eq!(o.status.code(), Some(3));
}

#[test]
fn select_and_save_need_the_flag_and_work_on_the_simulated_pedal() {
    let addr = serve();
    for args in [vec!["select", "x"], vec!["save"]] {
        let mut a = vec!["--wifi", addr.as_str()];
        a.extend(args.iter());
        let o = ctl(&a);
        assert_eq!(o.status.code(), Some(3), "{args:?}");
        assert!(text(&o.stderr).contains("--allow-write"));
    }
    let presets = text(&ctl(&["--wifi", &addr, "presets"]).stdout);
    let name = presets
        .lines()
        .nth(1)
        .and_then(|l| l.split_once(' ').map(|x| x.1))
        .expect("a second preset")
        .to_string();
    let o = ctl(&["--wifi", &addr, "--allow-write", "select", &name]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    assert!(text(&o.stdout).contains("active preset now"));
    let o = ctl(&["--wifi", &addr, "--allow-write", "save"]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    assert!(text(&o.stdout).contains("saved the active preset"));
}

#[test]
fn ctl_assign_rejects_a_range_that_is_not_a_number() {
    let addr = serve();
    for (min, max, what) in [("x", "90", "MIN"), ("10", "y", "MAX")] {
        let o = ctl(&[
            "--wifi",
            &addr,
            "--allow-write",
            "--experimental",
            "ctl-assign",
            "root\\settings\\misc\\ctl3",
            "1",
            "40",
            "root\\app\\reverb\\mix",
            min,
            max,
        ]);
        assert_eq!(o.status.code(), Some(1), "{what}");
        assert!(text(&o.stderr).contains(what), "{}", text(&o.stderr));
    }
}

#[test]
fn new_preset_stores_a_blank_one_and_send_ir_uploads_a_wav() {
    let addr = serve();
    let o = ctl(&[
        "--wifi",
        &addr,
        "--allow-write",
        "--experimental",
        "new-preset",
        "Blank Test",
    ]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    assert!(text(&o.stdout).contains("stored \"Blank Test\""));

    // send-ir: refused without both flags, then a real upload into an empty slot
    // cargo gives integration tests their own scratch folder inside target/, so nothing is written to a shared temp dir
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("stompctl-ir-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let wav = dir.join("click.wav");
    let data: Vec<u8> = (0..3000)
        .flat_map(|i| (0.5 * (-(i as f32) / 300.0).exp()).to_le_bytes())
        .collect();
    let mut b = b"RIFF".to_vec();
    b.extend((36 + data.len() as u32).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16u32.to_le_bytes());
    b.extend(3u16.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(48_000u32.to_le_bytes());
    b.extend((48_000u32 * 4).to_le_bytes());
    b.extend(4u16.to_le_bytes());
    b.extend(32u16.to_le_bytes());
    b.extend(b"data");
    b.extend((data.len() as u32).to_le_bytes());
    b.extend(data);
    std::fs::write(&wav, b).unwrap();
    let w = wav.to_str().unwrap();

    let o = ctl(&["--wifi", &addr, "send-ir", w, "Click", "0"]);
    assert_eq!(o.status.code(), Some(3));
    let list = text(&ctl(&["--wifi", &addr, "read", "root\\ir_list"]).stdout);
    let slot = serde_json::from_str::<Vec<String>>(list.trim())
        .unwrap()
        .iter()
        .position(String::is_empty)
        .expect("an empty IR slot")
        .to_string();
    let ex = [
        "--wifi",
        &addr,
        "--allow-write",
        "--experimental",
        "send-ir",
    ];
    let run = |rest: &[&str]| ctl(&[&ex[..], rest].concat());
    let o = run(&[w, "Click", "x"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(text(&o.stderr).contains("SLOT must be a number"));
    let o = run(&["/no/such/file.wav", "Click", &slot]);
    assert_eq!(o.status.code(), Some(1));
    assert!(text(&o.stderr).contains("cannot read"));
    let o = run(&[w, "Click", &slot]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    let out = text(&o.stdout);
    assert!(
        out.contains("uploaded \"Click\"") && out.contains("Some"),
        "{out}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn read_sizes_reports_sizes_and_paths_but_never_values() {
    let addr = serve();
    let o = ctl(&["--wifi", &addr, "read-sizes", "root\\app\\gate"]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    let out = text(&o.stdout);
    assert!(out.contains("root\\app\\gate #1: "), "{out}");
    assert!(out.contains("root\\app\\gate #2: "), "{out}");
    assert!(out.contains("bytes,") && out.contains("lines ["), "{out}");
    // two attempts per path, one line each: a value never needs printing
    assert_eq!(out.lines().count(), 2, "{out}");
    // without a path it is a usage error
    assert_eq!(ctl(&["--wifi", &addr, "read-sizes"]).status.code(), Some(2));
}

#[test]
fn timing_compares_browse_with_read_and_lists_each_block() {
    let addr = serve();
    let o = ctl(&["--wifi", &addr, "timing"]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    let out = text(&o.stdout);
    assert!(out.contains("browse root: "), "{out}");
    assert!(out.contains("read root:   "), "{out}");
    assert!(out.contains("nodes browsed, "), "{out}");
    assert!(out.contains("per-block browses of root\\app: "), "{out}");
    assert!(out.contains("per-branch reads: "), "{out}");
    assert!(out.contains("  browse root\\app\\"), "{out}");
    assert!(out.contains("  read root\\"), "{out}");
}

#[test]
fn watch_polls_read_only_and_prints_paths_not_values() {
    let addr = serve();
    // 0 seconds: the loop body never runs but the summary still prints
    let o = ctl(&["--wifi", &addr, "watch", "root\\app\\gate", "0"]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    assert_eq!(text(&o.stdout).trim(), "done: 0 blank polls");
    // one second: at least one poll happens, and an answer is shown by its paths
    let o = ctl(&["--wifi", &addr, "watch", "root\\app\\gate", "1"]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    let out = text(&o.stdout);
    assert!(
        out.contains("root\\app\\gate") || out.contains("blank polls"),
        "{out}"
    );
    assert!(out.trim_end().ends_with("blank polls"), "{out}");
    // a watch without a node is a usage error
    assert_eq!(ctl(&["--wifi", &addr, "watch"]).status.code(), Some(2));
}

#[test]
fn probe_list_prints_reply_sizes_and_paths_only() {
    let addr = serve();
    let o = ctl(&["--wifi", &addr, "probe-list"]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    let out = text(&o.stdout);
    assert!(out.starts_with("poll 1: "), "{out}");
    assert!(out.contains(" bytes in "), "{out}");
    // with a number argument it still polls once
    let o = ctl(&["--wifi", &addr, "probe-list", "5"]);
    assert!(o.status.success(), "{}", text(&o.stderr));
    assert!(text(&o.stdout).starts_with("poll 1: "));
}

#[test]
fn a_node_the_pedal_does_not_have_is_an_error_not_a_crash() {
    let addr = serve();
    let o = ctl(&["--wifi", &addr, "read", "root\\nope\\nothing"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(
        text(&o.stderr).starts_with("error: "),
        "{}",
        text(&o.stderr)
    );
    // a connection that cannot be made is reported the same way
    let o = ctl(&["--wifi", "127.0.0.1:1", "info"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(text(&o.stderr).starts_with("error: "));
}

#[test]
fn latency_batch_compares_one_frame_with_single_writes_and_restores_the_values() {
    let addr = serve();
    let (a, b) = ("root\\app\\reverb\\mix", "root\\app\\delay\\fdbk");
    let before = [a, b].map(|p| text(&ctl(&["--wifi", &addr, "read", p]).stdout));
    // refused without both flags
    let o = ctl(&["--wifi", &addr, "--allow-write", "latency-batch", "3", a, b]);
    assert_eq!(o.status.code(), Some(3));
    let o = ctl(&[
        "--wifi",
        &addr,
        "--allow-write",
        "--experimental",
        "latency-batch",
        "4",
        a,
        b,
    ]);
    let out = text(&o.stdout);
    assert!(o.status.success(), "{out} {}", text(&o.stderr));
    assert!(
        out.contains("one frame median") && out.contains("restored: [true, true]"),
        "{out}"
    );
    assert_eq!(
        [a, b].map(|p| text(&ctl(&["--wifi", &addr, "read", p]).stdout)),
        before
    );
}
