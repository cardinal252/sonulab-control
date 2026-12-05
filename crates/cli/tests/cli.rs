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
