//! `stompmidi`: a small, genuine MIDI sender and monitor. It talks to the operating system's MIDI ports (USB-MIDI
//! interfaces and cables, DIN through an interface, Bluetooth MIDI once paired in the OS, the IAC loopback), so it is the
//! way to try what the pedal does with a real control change. It does not use the pedal's USB serial link.
//!
//! ```text
//! stompmidi ports
//! stompmidi cc    [--port NAME] CHANNEL CC VALUE
//! stompmidi pc    [--port NAME] CHANNEL PROGRAM
//! stompmidi sweep [--port NAME] CHANNEL CC [FROM TO STEP MS]    up and back down, one message every MS
//! stompmidi listen [--port NAME] [SECONDS]                     print what arrives on an input
//! ```
//! `--port` is a case-insensitive part of a port's name; it may be left out when there is only one port.

use midir::{Ignore, MidiInput, MidiOutput};
use std::time::Duration;

/// A control change on `channel` (1-16): `[0xB0 | channel-1, cc, value]`.
pub fn control_change(channel: u8, cc: u8, value: u8) -> Result<[u8; 3], String> {
    Ok([
        0xB0 | channel_bits(channel)?,
        data("CC", cc)?,
        data("value", value)?,
    ])
}

/// A program change on `channel` (1-16): `[0xC0 | channel-1, program]`.
pub fn program_change(channel: u8, program: u8) -> Result<[u8; 2], String> {
    Ok([0xC0 | channel_bits(channel)?, data("program", program)?])
}

fn channel_bits(channel: u8) -> Result<u8, String> {
    if (1..=16).contains(&channel) {
        Ok(channel - 1)
    } else {
        Err("channel must be 1 to 16".into())
    }
}

fn data(what: &str, v: u8) -> Result<u8, String> {
    if v <= 127 {
        Ok(v)
    } else {
        Err(format!("{what} must be 0 to 127"))
    }
}

/// The values of a sweep: `from` up to `to` in steps of `step`, then back down (the turning point is sent once).
pub fn sweep_values(from: u8, to: u8, step: u8) -> Result<Vec<u8>, String> {
    let (from, to) = (data("FROM", from)?, data("TO", to)?);
    if step == 0 {
        return Err("STEP must be at least 1".into());
    }
    let (lo, hi) = (from.min(to), from.max(to));
    let mut up: Vec<u8> = (lo..=hi).step_by(step as usize).collect();
    if up.last() != Some(&hi) {
        up.push(hi);
    }
    let down: Vec<u8> = up.iter().rev().skip(1).copied().collect();
    Ok(up.into_iter().chain(down).collect())
}

/// Which port is meant: the only one, or the one whose name contains `want` (ignoring case).
pub fn pick_port(names: &[String], want: Option<&str>) -> Result<usize, String> {
    match (want, names.len()) {
        (_, 0) => Err("no MIDI ports found".into()),
        (None, 1) => Ok(0),
        (None, _) => Err(format!(
            "several MIDI ports, pass --port NAME; they are: {}",
            names.join(", ")
        )),
        (Some(w), _) => {
            let hits: Vec<usize> = (0..names.len())
                .filter(|&i| names[i].to_lowercase().contains(&w.to_lowercase()))
                .collect();
            match hits.as_slice() {
                [i] => Ok(*i),
                [] => Err(format!(
                    "no port matches {w:?}; they are: {}",
                    names.join(", ")
                )),
                _ => Err(format!(
                    "{w:?} matches several ports: {}",
                    hits.iter()
                        .map(|&i| names[i].as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                )),
            }
        }
    }
}

/// A line for a received message.
pub fn describe(msg: &[u8]) -> String {
    let ch = |s: u8| (s & 0x0F) + 1;
    match msg {
        [s, c, v] if s & 0xF0 == 0xB0 => {
            format!("control change  ch {}  CC {c}  value {v}", ch(*s))
        }
        [s, p] if s & 0xF0 == 0xC0 => format!("program change  ch {}  program {p}", ch(*s)),
        _ => format!("other: {msg:02X?}"),
    }
}

fn out_names(m: &MidiOutput) -> Vec<String> {
    m.ports()
        .iter()
        .map(|p| m.port_name(p).unwrap_or_default())
        .collect()
}

fn connect_out(want: Option<&str>) -> Result<midir::MidiOutputConnection, String> {
    // coverage: the port choice is tested through `pick_port`; connecting needs a real MIDI output.
    let m = MidiOutput::new("stompmidi").map_err(|e| e.to_string())?;
    let names = out_names(&m);
    let i = pick_port(&names, want)?;
    let port = m.ports().remove(i);
    println!("sending to: {}", names[i]);
    m.connect(&port, "stompmidi-out").map_err(|e| e.to_string())
}

fn num(args: &[String], i: usize, what: &str) -> Result<u8, String> {
    args.get(i)
        .ok_or_else(|| format!("missing {what}"))?
        .parse()
        .map_err(|_| format!("{what} must be a number"))
}

fn take_port(args: &mut Vec<String>) -> Result<Option<String>, String> {
    match args.iter().position(|a| a == "--port") {
        Some(i) if i + 1 < args.len() => {
            let v = args.remove(i + 1);
            args.remove(i);
            Ok(Some(v))
        }
        Some(_) => Err("--port needs a name".into()),
        None => Ok(None),
    }
}

/// Read `CHANNEL CC [FROM TO STEP MS]` into the channel, CC, the values to send and the pause between them.
fn sweep_plan(rest: &[String]) -> Result<(u8, u8, Vec<u8>, u64), String> {
    let (channel, cc) = (num(rest, 0, "CHANNEL")?, num(rest, 1, "CC")?);
    let opt = |i, d| {
        if rest.len() > i {
            num(rest, i, "number")
        } else {
            Ok(d)
        }
    };
    let values = sweep_values(opt(2, 0)?, opt(3, 127)?, opt(4, 8)?)?;
    let ms = u64::from(opt(5, 150)?).max(1);
    Ok((channel, cc, values, ms))
}

/// Send each value as a control change, pausing `ms` after each.
fn play(
    channel: u8,
    cc: u8,
    values: &[u8],
    ms: u64,
    send: &mut dyn FnMut(&[u8]) -> Result<(), String>,
) -> Result<(), String> {
    for &v in values {
        let msg = control_change(channel, cc, v)?;
        send(&msg)?;
        println!("sent: {}", describe(&msg));
        std::thread::sleep(Duration::from_millis(ms));
    }
    Ok(())
}

fn run(mut args: Vec<String>) -> Result<(), String> {
    let port = take_port(&mut args)?;
    let port = port.as_deref();
    let Some(cmd) = args.first().cloned() else {
        return Err(
            "usage: stompmidi ports | cc | pc | sweep | listen (see the file header)".into(),
        );
    };
    let rest = &args[1..];
    match cmd.as_str() {
        "ports" => {
            let o = MidiOutput::new("stompmidi").map_err(|e| e.to_string())?;
            let i = MidiInput::new("stompmidi").map_err(|e| e.to_string())?;
            println!("outputs:");
            out_names(&o).iter().for_each(|n| println!("  {n}"));
            println!("inputs:");
            i.ports()
                .iter()
                .for_each(|p| println!("  {}", i.port_name(p).unwrap_or_default()));
            Ok(())
        }
        "cc" => {
            let msg = control_change(
                num(rest, 0, "CHANNEL")?,
                num(rest, 1, "CC")?,
                num(rest, 2, "VALUE")?,
            )?;
            connect_out(port)?.send(&msg).map_err(|e| e.to_string())?; // coverage: needs a real MIDI output
            println!("sent: {}", describe(&msg));
            Ok(())
        }
        "pc" => {
            let msg = program_change(num(rest, 0, "CHANNEL")?, num(rest, 1, "PROGRAM")?)?;
            connect_out(port)?.send(&msg).map_err(|e| e.to_string())?; // coverage: needs a real MIDI output
            println!("sent: {}", describe(&msg));
            Ok(())
        }
        "sweep" => {
            let (channel, cc, values, ms) = sweep_plan(rest)?;
            let mut out = connect_out(port)?; // coverage: needs a real MIDI output
            play(channel, cc, &values, ms, &mut |msg| {
                out.send(msg).map_err(|e| e.to_string())
            })
        }
        "listen" => {
            let secs = if rest.is_empty() {
                10
            } else {
                num(rest, 0, "SECONDS")?
            };
            let mut m = MidiInput::new("stompmidi").map_err(|e| e.to_string())?;
            m.ignore(Ignore::None);
            let names: Vec<String> = m
                .ports()
                .iter()
                .map(|p| m.port_name(p).unwrap_or_default())
                .collect();
            let i = pick_port(&names, port)?;
            let p = m.ports().remove(i);
            println!("listening on: {} for {secs} s", names[i]);
            // coverage: needs a real MIDI input
            let _conn = m
                .connect(
                    &p,
                    "stompmidi-in",
                    |_, msg, _| println!("received: {}", describe(msg)),
                    (),
                )
                .map_err(|e| e.to_string())?;
            std::thread::sleep(Duration::from_secs(u64::from(secs)));
            Ok(())
        }
        other => Err(format!("unknown command {other:?}")),
    }
}

fn main() {
    // coverage: process entry point; `run` is tested.
    if let Err(e) = run(std::env::args().skip(1).collect()) {
        eprintln!("error: {e}");
        std::process::exit(2);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_are_the_bytes_midi_defines_and_are_range_checked() {
        assert_eq!(control_change(1, 40, 127).unwrap(), [0xB0, 40, 127]);
        assert_eq!(control_change(16, 0, 0).unwrap(), [0xBF, 0, 0]);
        assert_eq!(program_change(3, 5).unwrap(), [0xC2, 5]);
        for bad in [
            control_change(0, 1, 1),
            control_change(17, 1, 1),
            control_change(1, 128, 1),
            control_change(1, 1, 128),
        ] {
            assert!(bad.is_err());
        }
        assert!(program_change(1, 128).is_err() && program_change(0, 1).is_err());
    }

    #[test]
    fn a_sweep_goes_up_and_back_down_and_always_reaches_the_ends() {
        assert_eq!(sweep_values(0, 127, 64).unwrap(), vec![0, 64, 127, 64, 0]);
        assert_eq!(sweep_values(0, 4, 2).unwrap(), vec![0, 2, 4, 2, 0]);
        assert_eq!(sweep_values(10, 10, 5).unwrap(), vec![10]);
        assert_eq!(sweep_values(127, 0, 127).unwrap(), vec![0, 127, 0]); // the order of FROM and TO does not matter
        assert!(sweep_values(0, 200, 1).is_err() && sweep_values(0, 10, 0).is_err());
    }

    #[test]
    fn a_port_is_the_only_one_or_the_one_named() {
        let two = vec!["IAC Driver Bus 1".to_string(), "UM-ONE MIDI 1".to_string()];
        assert_eq!(pick_port(&two[..1], None), Ok(0));
        assert!(pick_port(&two, None).unwrap_err().contains("--port"));
        assert_eq!(pick_port(&two, Some("um-one")), Ok(1));
        assert!(pick_port(&two, Some("1")).unwrap_err().contains("several"));
        assert!(pick_port(&two, Some("nope"))
            .unwrap_err()
            .contains("no port"));
        assert!(pick_port(&[], None).is_err());
    }

    #[test]
    fn received_messages_read_back_in_plain_words() {
        assert_eq!(
            describe(&[0xB0, 40, 127]),
            "control change  ch 1  CC 40  value 127"
        );
        assert_eq!(describe(&[0xC1, 7]), "program change  ch 2  program 7");
        assert!(describe(&[0xF8]).starts_with("other"));
    }

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    /// A port name no real machine has, so these tests never send anything even where MIDI ports exist.
    const NO_SUCH_PORT: &[&str] = &["--port", "no-such-port-for-tests"];

    #[test]
    fn bad_command_lines_are_explained_before_any_port_is_opened() {
        assert!(run(args(&[])).unwrap_err().contains("usage"));
        assert!(run(args(&["bogus"]))
            .unwrap_err()
            .contains("unknown command"));
        assert!(run(args(&["cc", "--port"]))
            .unwrap_err()
            .contains("--port needs"));
        assert!(run(args(&["cc"])).unwrap_err().contains("missing CHANNEL"));
        assert!(run(args(&["cc", "1", "2"]))
            .unwrap_err()
            .contains("missing VALUE"));
        assert!(run(args(&["cc", "1", "2", "x"]))
            .unwrap_err()
            .contains("must be a number"));
        assert!(run(args(&["cc", "17", "2", "3"]))
            .unwrap_err()
            .contains("channel"));
        assert!(run(args(&["pc", "1"]))
            .unwrap_err()
            .contains("missing PROGRAM"));
        assert!(run(args(&["pc", "1", "200"]))
            .unwrap_err()
            .contains("program"));
        assert!(run(args(&["sweep", "1"]))
            .unwrap_err()
            .contains("missing CC"));
        assert!(run(args(&["sweep", "1", "2", "0", "10", "0"]))
            .unwrap_err()
            .contains("STEP"));
        assert!(run(args(&["listen", "x"])).unwrap_err().contains("SECONDS"));
    }

    #[test]
    fn an_unknown_port_is_refused_for_every_command_that_needs_one() {
        let with_port = |cmd: &[&str]| {
            let mut a = args(cmd);
            a.extend(args(NO_SUCH_PORT));
            run(a).unwrap_err()
        };
        // either there is no MIDI service at all (a CI runner without ALSA sequencer), no ports, or none matches: never a send
        for cmd in [
            &["cc", "1", "2", "3"][..],
            &["pc", "1", "2"],
            &["sweep", "1", "2"],
            &["listen", "0"],
        ] {
            let e = with_port(cmd);
            assert!(
                e.contains("no MIDI ports")
                    || e.contains("no port matches")
                    || e.contains("could not be initialized"),
                "{e}"
            );
        }
    }

    #[test]
    fn listing_ports_never_fails_on_a_machine_with_a_midi_service() {
        // a headless machine may have no MIDI service at all: only the shape of the answer matters
        let _ = run(args(&["ports"]));
    }

    #[test]
    fn a_sweep_plan_has_defaults_and_overrides() {
        let (ch, cc, v, ms) = sweep_plan(&args(&["2", "40"])).unwrap();
        assert_eq!((ch, cc, ms), (2, 40, 150));
        assert_eq!((v[0], *v.last().unwrap(), v.contains(&127)), (0, 0, true));
        let (_, _, v, ms) = sweep_plan(&args(&["1", "1", "10", "20", "5", "0"])).unwrap();
        assert_eq!((v, ms), (vec![10, 15, 20, 15, 10], 1)); // 0 ms is raised to 1
    }

    #[test]
    fn playing_a_sweep_sends_each_value_and_stops_at_the_first_failure() {
        let mut sent = Vec::new();
        play(1, 40, &[0, 64], 1, &mut |m| {
            sent.push(m.to_vec());
            Ok(())
        })
        .unwrap();
        assert_eq!(sent, vec![vec![0xB0, 40, 0], vec![0xB0, 40, 64]]);
        let mut n = 0;
        let e = play(1, 40, &[1, 2, 3], 1, &mut |_| {
            n += 1;
            Err("broken".into())
        })
        .unwrap_err();
        assert_eq!((e.as_str(), n), ("broken", 1));
        assert!(play(0, 40, &[1], 1, &mut |_| Ok(())).is_err()); // bad channel
    }

    #[test]
    fn the_port_option_can_come_anywhere() {
        let mut a = args(&["cc", "--port", "IAC", "1", "2", "3"]);
        assert_eq!(take_port(&mut a).unwrap().as_deref(), Some("IAC"));
        assert_eq!(a, args(&["cc", "1", "2", "3"]));
        let mut a = args(&["cc"]);
        assert_eq!(take_port(&mut a).unwrap(), None);
    }
}
