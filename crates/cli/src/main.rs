//! `stompctl` — read (and, only with --allow-write, write) a StompStation PRO over USB.

use serde_json::Value;
use stomp_core::ble::BleTransport;
use stomp_core::{serial, Client, Kind, Transport};

fn usage() -> ! {
    eprintln!(
        "usage: stompctl [--port PATH | --ble | --wifi [HOST:PORT]] [--allow-write] <command>\n\n\
         commands:\n  ports                     list StompStation USB serial ports\n  \
         scan                      find pedals on the network (Wi-Fi / Ethernet)\n  \
         info                      name, firmware version, id\n  \
         presets                   list preset names\n  \
         tree [PATH]               print the node tree (default root\\app)\n  \
         read PATH                 read one node's value\n  \
         browse PATH               raw browse output\n  \
         timing                    read-only: time a full `browse root` against `read root`, and check the read covers every node\n                            the browse returned (what the app's saved-tree connect relies on); prints sizes, times and any missing paths\n  \
         read-sizes PATH...        read-only: `read` each PATH twice and print bytes, line count and the first few paths (never values)\n  \
         watch PATH [SECONDS]      read-only: `read` PATH once a second (default 30 s) and print only polls that return something: paths, never values.\n                            Turn knobs on the pedal meanwhile to see whether container reads report changes\n  \
         probe-list [ARG] [N]      read-only: send the undocumented `list` verb N times (default 1, 2 s apart), optionally with a number ARG;\n                            prints reply sizes and which paths came back, never values. Change a knob on the pedal between polls\n  \
         write PATH JSON           write a verified value (needs --allow-write; no chain, sys or settings)\n  \
         latency PATH [N]          time N checked writes of one parameter (default 20), then restore it (needs --allow-write)\n  \
         latency-batch N PATH...   EXPERIMENTAL: time N rounds of one frame holding a write for every PATH (floats; at least 2) against the same\n                            writes sent one at a time, then restore them; prints echoes per path, never the frame text (needs --allow-write --experimental)\n  \
         select NAME               make NAME the active preset (needs --allow-write)\n  \
         move-preset FROM TO       EXPERIMENTAL: take the preset in FROM and put it in TO (from 0; needs --allow-write --experimental)\n  \
         delete-preset SLOT        EXPERIMENTAL: erase the preset in SLOT (from 0; needs --allow-write --experimental)\n  \
         new-preset NAME [SLOT]    EXPERIMENTAL: a BLANK preset (chain cleared, defaults) stored as NAME (needs --allow-write --experimental)\n  \
         ctl-assign CTL SLOT CC TARGET [MIN MAX]\n                            EXPERIMENTAL: make controller CTL (e.g. root\\settings\\misc\\ctl3) answer to MIDI CC 32-127 and link SLOT (1-3) to the\n                            parameter TARGET (an empty one clears the link), range MIN..MAX percent (default 0 100); prints what the pedal reports\n                            back (needs --allow-write --experimental; the app refuses this on a pedal until it is confirmed)\n  \
         save                      overwrite the active stored preset with its current state (needs --allow-write)\n         firmware-update FILE [check]\n                            EXPERIMENTAL: send a .upd firmware file to a pedal that is in update mode (switch off, wait ten seconds, switch on, hold UPD at the logo);\n                            `check` only looks at the file and the pedal. Needs --allow-write --experimental to send. The new firmware starts after a power-cycle\n         send-ir FILE NAME SLOT    EXPERIMENTAL: put a 48 kHz mono .wav in the EMPTY IR slot SLOT (from 0) under NAME\n                            (needs --allow-write and --experimental; the app refuses this on a pedal until it is confirmed)\n         send-model amp|drive FILE...\n                            EXPERIMENTAL: send each .nam to the next EMPTY slot of the amp or drive list, named after the file, and read the\n                            list back each time (needs --allow-write and --experimental; the app refuses this on a pedal until it is confirmed)\n         pull-model amp|drive SLOT [FILE]\n                            copy the model in SLOT off the pedal to FILE (default: its name + .nam); reads only\n         rename-model amp|drive|ir SLOT NAME / delete-model amp|drive|ir SLOT / move-model amp|drive|ir FROM TO\n                            EXPERIMENTAL: change what is on the pedal (captured from VoidX, never tried on a pedal; needs --allow-write --experimental)\n         rename-model-long amp|drive|ir SLOT NAME\n                            EXPERIMENTAL: as rename-model but allows a name up to 127 characters, to find the pedal's limit (needs --allow-write --experimental)\n         select-model PATH NAME [keep]\n                            EXPERIMENTAL: choose the model NAME at the plist PATH, read it back, then restore the original (or leave it with keep) (needs --allow-write --experimental)\n         headphones-test           EXPERIMENTAL: set the headphones option to the other one, read it back, restore it (needs --allow-write --experimental)\n         save-as NAME [SLOT]       EXPERIMENTAL: store the current preset under NAME in the first empty slot (or the empty SLOT, from 0)\n                            (needs --allow-write and --experimental; the app refuses this on a pedal until it is confirmed)\n\n\
         --ble connects over Bluetooth LE instead of USB (the terminal needs Bluetooth permission).\n\
         --wifi connects over the network: give HOST:PORT, or omit it to use the first pedal `scan` finds."
    );
    std::process::exit(2);
}

fn main() {
    if let Err(e) = run() {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

fn run() -> stomp_core::Result<()> {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let allow_write = take_flag(&mut args, "--allow-write");
    let experimental = take_flag(&mut args, "--experimental");
    let port = take_opt(&mut args, "--port");
    let ble = take_flag(&mut args, "--ble");
    let wifi = take_opt_or_flag(&mut args, "--wifi");
    let Some(cmd) = args.first().cloned() else {
        usage()
    };

    if cmd == "ports" {
        for p in serial::find_ports()? {
            println!("{p}");
        }
        return Ok(());
    }

    // coverage: `scan` and `--wifi` without an address wait on mDNS discovery of a real pedal;
    // `--ble` needs a Bluetooth adapter and `--port`/USB auto-pick needs the device (see tests/cli.rs).
    if cmd == "scan" {
        for f in stomp_core::net::discover(std::time::Duration::from_secs(5))? {
            println!("{}\t{}", f.address, f.name);
        }
        return Ok(());
    }

    let transport: Box<dyn Transport> = if let Some(addr) = &wifi {
        let addr = match addr {
            Some(a) => a.clone(),
            None => {
                stomp_core::net::discover(std::time::Duration::from_secs(5))?
                    .into_iter()
                    .next()
                    .ok_or(stomp_core::Error::NoDevice)?
                    .address
            }
        };
        Box::new(stomp_core::net::TcpTransport::connect(&addr)?)
    } else if ble {
        Box::new(BleTransport::connect_first()?)
    } else {
        match port {
            Some(p) => Box::new(serial::SerialTransport::open(&p)?),
            None => Box::new(serial::SerialTransport::open_first()?),
        }
    };
    let mut c = Client::new(transport);
    match (cmd.as_str(), &args[1..]) {
        ("info", _) => {
            let i = c.info()?;
            println!("{} fw {} id {}", i.name, i.version, mask(&i.id));
        }
        ("presets", _) => {
            let t = c.browse("root\\presets")?;
            if let Some(Value::Array(a)) = t.get("root\\presets").map(|n| &n.value) {
                for (i, n) in a
                    .iter()
                    .enumerate()
                    .filter(|(_, n)| n.as_str().is_some_and(|s| !s.is_empty()))
                {
                    println!("{:02} {}", i + 1, n.as_str().unwrap());
                }
            }
        }
        ("tree", rest) => {
            let root = rest.first().map(String::as_str).unwrap_or("root\\app");
            let t = c.browse(root)?;
            for p in t.skipped() {
                eprintln!("note: left out {p}: the pedal sent it as invalid JSON (leftover bytes in an unused node)");
            }
            for n in t.iter() {
                let depth = n
                    .path
                    .matches('\\')
                    .count()
                    .saturating_sub(root.matches('\\').count());
                let v = match &n.kind {
                    Kind::Float { unit, .. } => format!("{} {unit}", n.value),
                    _ => n.value.to_string(),
                };
                println!(
                    "{}{} [{}] {}",
                    "  ".repeat(depth),
                    n.name(),
                    n.desc,
                    trunc(&v, 60)
                );
            }
        }
        ("read-sizes", paths) if !paths.is_empty() => {
            for p in paths {
                for attempt in 1..=2 {
                    let r = c.request_raw(&format!("read {p}"))?;
                    let lines = stomp_core::frame::split_lines(&r);
                    let names: Vec<&str> = lines
                        .iter()
                        .map(|l| stomp_core::frame::split_path_json(l).0)
                        .take(4)
                        .collect();
                    println!(
                        "{p} #{attempt}: {} bytes, {} lines {names:?}",
                        r.len(),
                        lines.len()
                    );
                }
            }
        }
        ("watch", [p, rest @ ..]) => {
            let secs = rest
                .first()
                .and_then(|n| n.parse::<u64>().ok())
                .unwrap_or(30);
            let start = std::time::Instant::now();
            let mut quiet = 0u64;
            while start.elapsed().as_secs() < secs {
                let r = c.request_raw(&format!("read {p}"))?;
                let paths: Vec<&str> = stomp_core::frame::split_lines(&r)
                    .into_iter()
                    .map(|l| stomp_core::frame::split_path_json(l).0)
                    .filter(|l| !l.is_empty())
                    .collect();
                if paths.is_empty() {
                    quiet += 1;
                } else {
                    println!("{:>5.1}s: {} bytes", start.elapsed().as_secs_f32(), r.len());
                    for l in paths.iter().take(10) {
                        println!("    {l}");
                    }
                }
                std::thread::sleep(std::time::Duration::from_secs(1));
            }
            println!("done: {quiet} blank polls");
        }
        ("timing", _) => {
            let t0 = std::time::Instant::now();
            let browse = c.request_raw("browse root")?;
            let browse_ms = t0.elapsed().as_millis();
            let t1 = std::time::Instant::now();
            let read = c.request_raw("read root")?;
            let read_ms = t1.elapsed().as_millis();
            println!("browse root: {} bytes in {browse_ms} ms", browse.len());
            println!("read root:   {} bytes in {read_ms} ms", read.len());
            let tree = stomp_core::Tree::from_browse(&browse)?;
            let seen: std::collections::HashSet<&str> = stomp_core::frame::split_lines(&read)
                .into_iter()
                .map(|l| stomp_core::frame::split_path_json(l).0)
                .collect();
            let missing: Vec<&str> = tree
                .iter()
                .map(|n| n.path.as_str())
                .filter(|p| !seen.contains(p))
                .collect();
            println!(
                "{} nodes browsed, {} missing from the read{}",
                tree.len(),
                missing.len(),
                if missing.is_empty() {
                    ": the saved-tree connect would work"
                } else {
                    ": the app would fall back to a full browse"
                }
            );
            for p in missing.iter().take(20) {
                println!("  missing {p}");
            }
            // What lazy loading would cost: one `browse` per effect block under root\app.
            let t3 = std::time::Instant::now();
            let mut total = 0;
            let blocks = tree.children("root\\app");
            for b in &blocks {
                let t = std::time::Instant::now();
                let r = c.request_raw(&format!("browse {}", b.path))?;
                total += r.len();
                println!(
                    "  browse {}: {} bytes in {} ms",
                    b.path,
                    r.len(),
                    t.elapsed().as_millis()
                );
            }
            println!(
                "per-block browses of root\\app: {} blocks, {total} bytes in {} ms",
                blocks.len(),
                t3.elapsed().as_millis()
            );
            // The same coverage when each top-level branch is read on its own.
            let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
            let mut bytes = 0;
            let t2 = std::time::Instant::now();
            for top in tree.children("root") {
                let r = c.request_raw(&format!("read {}", top.path))?;
                bytes += r.len();
                let got = stomp_core::frame::split_lines(&r)
                    .into_iter()
                    .map(|l| stomp_core::frame::split_path_json(l).0.to_string())
                    .collect::<Vec<_>>();
                println!(
                    "  read {}: {} bytes, {} lines",
                    top.path,
                    r.len(),
                    got.len()
                );
                seen.extend(got);
            }
            let still: Vec<&str> = tree
                .iter()
                .map(|n| n.path.as_str())
                .filter(|p| *p != "root" && !seen.contains(*p))
                .collect();
            println!(
                "per-branch reads: {bytes} bytes in {} ms, {} nodes still missing",
                t2.elapsed().as_millis(),
                still.len()
            );
            for p in still.iter().take(20) {
                println!("  missing {p}");
            }
        }
        ("probe-list", rest) => {
            let arg = rest.first().and_then(|a| a.parse::<u64>().ok());
            let times = rest.get(1).and_then(|n| n.parse::<u32>().ok()).unwrap_or(1);
            for i in 0..times {
                if i > 0 {
                    std::thread::sleep(std::time::Duration::from_secs(2));
                }
                let started = std::time::Instant::now();
                let reply = c.list_raw(arg)?;
                println!(
                    "poll {}: {} bytes in {} ms",
                    i + 1,
                    reply.len(),
                    started.elapsed().as_millis()
                );
                for line in stomp_core::frame::split_lines(&reply).into_iter().take(40) {
                    // Paths only: values can hold the licence key, password or Wi-Fi details.
                    match line.split_once(':') {
                        Some((path, _)) if path.starts_with("root") => println!("  {path}"),
                        _ => println!("  (line) {}", trunc(line, 40)),
                    }
                }
            }
        }
        ("read", [p]) => println!("{}", c.read_value(p)?),
        ("browse", [p]) => {
            for n in c.browse(p)?.iter() {
                println!("{}", n.to_line());
            }
        }
        ("write", [p, json]) => {
            if !allow_write {
                eprintln!("refusing to write: pass --allow-write to change the device");
                std::process::exit(3);
            }
            // Same hardware policy as the app: the CLI only ever talks to a real pedal.
            if let Err(why) = stomp_core::hardware_write_allowed(
                if wifi.is_some() {
                    "wifi"
                } else if ble {
                    "ble"
                } else {
                    "usb"
                },
                stomp_core::WriteKind::Value,
                p,
            ) {
                eprintln!("refusing to write {p}: {why}");
                std::process::exit(3);
            }
            let v: Value = serde_json::from_str(json)?;
            // Same validation as the app: only the target node's metadata is needed.
            let mut t = c.browse(p)?;
            println!("{}", c.write_checked(&mut t, p, &v)?);
        }
        ("headphones-test", []) => {
            // Controlled test of `root\settings\misc\headp`: write the other option, read it back, then put the original back.
            if !(allow_write && experimental) {
                eprintln!("refusing: headphones-test writes a setting that is not yet enabled on the pedal; pass --allow-write --experimental");
                std::process::exit(3);
            }
            const HEADP: &str = "root\\settings\\misc\\headp";
            let original = c.read_value(HEADP)?;
            let other = if original == "STEREO" {
                Value::from("MONO/L")
            } else {
                Value::from("STEREO")
            };
            println!("headphones now {original}; trying {other}");
            let mut t = c.browse(HEADP)?;
            c.write_checked(&mut t, HEADP, &other)?;
            let back = c.read_value(HEADP)?;
            println!("read back after the write: {back}");
            let mut t = c.browse(HEADP)?;
            c.write_checked(&mut t, HEADP, &original)?;
            let restored = c.read_value(HEADP)?;
            println!("read back after restoring: {restored}");
            if back != other || restored != original {
                eprintln!("MISMATCH: the pedal did not hold the value");
                std::process::exit(4);
            }
            println!("ok: the write was held and the original is back");
        }
        ("latency", [p, rest @ ..]) => {
            // Times N checked writes of one parameter (alternating its value and 0.01 away), then restores it.
            if !allow_write {
                eprintln!("refusing to write: pass --allow-write to change the device");
                std::process::exit(3);
            }
            let src = if wifi.is_some() {
                "wifi"
            } else if ble {
                "ble"
            } else {
                "usb"
            };
            if let Err(why) =
                stomp_core::hardware_write_allowed(src, stomp_core::WriteKind::Value, p)
            {
                eprintln!("refusing to write {p}: {why}");
                std::process::exit(3);
            }
            let n: usize = rest
                .first()
                .map_or(Ok(20), |s| s.parse())
                .map_err(|_| stomp_core::Error::Protocol("N must be a number".into()))?;
            let mut t = c.browse(p)?;
            let orig = c.read_value(p)?;
            let Some(o) = orig.as_f64() else {
                return Err(stomp_core::Error::Protocol(format!("{p} is not a number")));
            };
            let other = if o > 0.5 { o - 0.01 } else { o + 0.01 };
            let mut ms = Vec::new();
            for i in 0..n {
                let v = serde_json::json!(if i.is_multiple_of(2) { other } else { o });
                let t0 = std::time::Instant::now();
                let r = c.write_checked(&mut t, p, &v);
                ms.push(t0.elapsed().as_secs_f64() * 1000.0);
                if let Err(e) = r {
                    let _ = c.write_checked(&mut t, p, &orig);
                    return Err(e);
                }
            }
            c.write_checked(&mut t, p, &orig)?;
            ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
            println!(
                "{n} writes of {p}: min {:.0} ms, median {:.0} ms, max {:.0} ms; restored to {orig}; now reads {}",
                ms[0], ms[ms.len() / 2], ms[ms.len() - 1], c.read_value(p)?
            );
        }
        ("latency-batch", [n, paths @ ..]) if paths.len() >= 2 => {
            // Compares one frame of several writes with the same writes one by one (docs/write-policy.md,
            // "Enabling batched bridge writes on a pedal"). Every parameter is nudged 0.01 and put back.
            let src = if wifi.is_some() {
                "wifi"
            } else if ble {
                "ble"
            } else {
                "usb"
            };
            if !(allow_write && experimental) {
                eprintln!("refusing: batched writes are not yet enabled on the pedal; pass --allow-write --experimental");
                std::process::exit(3);
            }
            for p in paths {
                if let Err(why) =
                    stomp_core::hardware_write_allowed(src, stomp_core::WriteKind::Value, p)
                {
                    eprintln!("refusing to write {p}: {why}");
                    std::process::exit(3);
                }
            }
            let n: usize = n
                .parse()
                .map_err(|_| stomp_core::Error::Protocol("N must be a number".into()))?;
            let mut t = c.browse("root")?;
            let mut orig = Vec::new();
            for p in paths {
                let v = c.read_value(p)?;
                if v.as_f64().is_none() {
                    return Err(stomp_core::Error::Protocol(format!("{p} is not a number")));
                }
                orig.push((p.clone(), v));
            }
            let nudged = |i: usize| -> Vec<(String, Value)> {
                orig.iter()
                    .map(|(p, v)| {
                        let o = v.as_f64().unwrap_or(0.0);
                        let other = if o > 0.5 { o - 0.01 } else { o + 0.01 };
                        (
                            p.clone(),
                            serde_json::json!(if i.is_multiple_of(2) { other } else { o }),
                        )
                    })
                    .collect()
            };
            let median = |mut ms: Vec<f64>| {
                ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
                ms[ms.len() / 2]
            };
            let (mut batch_ms, mut single_ms) = (Vec::new(), Vec::new());
            let mut failure = None;
            for i in 0..n {
                let t0 = std::time::Instant::now();
                match c.write_many_checked(&mut t, &nudged(i)) {
                    Ok(r) => {
                        batch_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
                        for (r, p) in r.iter().zip(paths) {
                            if let Err(e) = r {
                                println!("round {i}: {p} not confirmed in the batch: {e}");
                                failure = Some(());
                            }
                        }
                    }
                    Err(e) => {
                        eprintln!("round {i}: the batch failed: {e}");
                        failure = Some(());
                    }
                }
                if failure.is_some() {
                    break;
                }
                let t0 = std::time::Instant::now();
                for (p, v) in nudged(i + 1) {
                    if let Err(e) = c.write_checked(&mut t, &p, &v) {
                        eprintln!("round {i}: single write of {p} failed: {e}");
                        failure = Some(());
                    }
                }
                single_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
                if failure.is_some() {
                    break;
                }
            }
            for (p, v) in &orig {
                let _ = c.write_checked(&mut t, p, v);
            }
            let now: Vec<bool> = orig
                .iter()
                .map(|(p, v)| c.read_value(p).is_ok_and(|x| &x == v))
                .collect();
            if !batch_ms.is_empty() && !single_ms.is_empty() {
                println!(
                    "{} parameters, {} rounds: one frame median {:.0} ms; one at a time median {:.0} ms",
                    paths.len(),
                    batch_ms.len(),
                    median(batch_ms),
                    median(single_ms)
                );
            }
            println!("restored: {now:?}");
            if failure.is_some() || now.iter().any(|ok| !ok) {
                std::process::exit(1);
            }
        }
        ("select", [name]) => {
            if !allow_write {
                eprintln!("refusing: select changes the pedal's active preset; pass --allow-write");
                std::process::exit(3);
            }
            let mut t = c.browse("root")?;
            let changed = c.select_preset(&mut t, name)?;
            println!("active preset now: {}", c.read_value("root\\app\\preset")?);
            // Check what the refresh (`read root\app`) missed: browse again and compare.
            let fresh = c.browse("root")?;
            let stale: Vec<&str> = fresh
                .iter()
                .filter(|n| n.path.starts_with("root\\app") && !n.name().starts_with('_'))
                .filter(|n| t.get(&n.path).map(|o| &o.value) != Some(&n.value))
                .map(|n| n.path.as_str())
                .collect();
            println!(
                "the refresh picked up {} changed values; a full browse says {} values under root\\app still differ",
                changed.len(),
                stale.len()
            );
            for p in stale.iter().take(10) {
                println!("  stale {p}");
            }
        }
        ("move-preset", [from, to]) => {
            if !(allow_write && experimental) {
                eprintln!("refusing: move-preset reorders stored presets and is not yet enabled on the pedal; pass --allow-write --experimental");
                std::process::exit(3);
            }
            let num = |s: &String| -> stomp_core::Result<usize> {
                s.parse().map_err(|_| {
                    stomp_core::Error::Rejected("FROM and TO must be numbers (from 0)".into())
                })
            };
            let (from, to) = (num(from)?, num(to)?);
            let mut t = c.browse("root")?;
            let list = |t: &stomp_core::Tree| -> Vec<String> {
                t.get("root\\presets")
                    .and_then(|n| n.value.as_array())
                    .map(|a| {
                        a.iter()
                            .map(|v| v.as_str().unwrap_or("").to_string())
                            .collect()
                    })
                    .unwrap_or_default()
            };
            let before = list(&t);
            c.move_preset(&mut t, from, to)?;
            let after = list(&c.browse("root\\presets")?);
            for (i, (a, b)) in before.iter().zip(after.iter()).enumerate() {
                if a != b {
                    println!("  slot {i}: {a:?} -> {b:?}");
                }
            }
            println!("moved slot {from} to slot {to}");
        }
        ("ctl-assign", [ctl, slot, cc, target, rest @ ..])
            if rest.is_empty() || rest.len() == 2 =>
        {
            if !(allow_write && experimental) {
                eprintln!("refusing: ctl-assign writes a controller's source, address and link and is not yet enabled on the pedal; pass --allow-write --experimental");
                std::process::exit(3);
            }
            let bad = |what: &str| stomp_core::Error::Rejected(format!("{what} must be a number"));
            let link = stomp_core::ControllerLink {
                slot: slot.parse().map_err(|_| bad("SLOT"))?,
                cc: cc.parse().map_err(|_| bad("CC"))?,
                target: target.clone(),
                min: rest
                    .first()
                    .map_or(Ok(0.0), |v| v.parse())
                    .map_err(|_| bad("MIN"))?,
                max: rest
                    .get(1)
                    .map_or(Ok(100.0), |v| v.parse())
                    .map_err(|_| bad("MAX"))?,
            };
            // The pedal sometimes answers a browse with a cut-off reply, so a node the checks need can be missing: read again
            // (nothing has been sent at that point) before believing the controller or target is wrong.
            let mut attempt = 1;
            let changed = loop {
                let mut t = c.browse("root")?;
                match c.assign_controller(&mut t, ctl, &link) {
                    Err(stomp_core::Error::Rejected(m))
                        if attempt < 6
                            && (m.contains("not a controller")
                                || m.contains("no link")
                                || m.contains("not a parameter")) =>
                    {
                        attempt += 1;
                    }
                    other => break other?,
                }
            };
            println!("{} node(s) changed", changed.len());
            // The echo of a write is not proof (the firmware can revert what it dislikes): read each node back.
            for leaf in [
                "src",
                "opt1_address",
                &format!("lnk{}\\lnk", link.slot),
                &format!("lnk{}\\min", link.slot),
                &format!("lnk{}\\max", link.slot),
            ] {
                let path = format!("{ctl}\\{leaf}");
                println!("  {path} = {}", c.read_value(&path)?);
            }
        }
        ("save", []) => {
            if !allow_write {
                eprintln!("refusing: save overwrites the active stored preset; pass --allow-write");
                std::process::exit(3);
            }
            let t = c.browse("root")?;
            c.save_preset(&t)?;
            println!("saved the active preset in place");
        }
        ("delete-preset", [slot]) => {
            if !(allow_write && experimental) {
                eprintln!("refusing: delete-preset erases a stored preset and is not yet enabled on the pedal; pass --allow-write --experimental");
                std::process::exit(3);
            }
            let slot: usize = slot.parse().map_err(|_| {
                stomp_core::Error::Rejected("SLOT must be a number (from 0)".into())
            })?;
            let mut t = c.browse("root")?;
            let list = |t: &stomp_core::Tree| -> Vec<String> {
                t.get("root\\presets")
                    .and_then(|n| n.value.as_array())
                    .map(|a| {
                        a.iter()
                            .map(|v| v.as_str().unwrap_or("").to_string())
                            .collect()
                    })
                    .unwrap_or_default()
            };
            let before = list(&t);
            println!(
                "slot {slot} holds {:?}",
                before.get(slot).cloned().unwrap_or_default()
            );
            c.delete_preset(&mut t, slot)?;
            let after = list(&c.browse("root\\presets")?);
            for (i, (a, b)) in before.iter().zip(after.iter()).enumerate() {
                if a != b {
                    println!("  slot {i}: {a:?} -> {b:?}");
                }
            }
            println!(
                "deleted: slot {slot} is now {:?}",
                after.get(slot).cloned().unwrap_or_default()
            );
        }
        (cmd @ ("save-as" | "new-preset"), [name, rest @ ..]) if rest.len() <= 1 => {
            if !(allow_write && experimental) {
                eprintln!("refusing: save-as writes a stored preset and is unconfirmed on the pedal; pass --allow-write --experimental");
                std::process::exit(3);
            }
            let mut t = c.browse("root")?;
            let names = |t: &stomp_core::Tree| -> Vec<String> {
                t.get("root\\presets")
                    .and_then(|n| n.value.as_array())
                    .map(|a| {
                        a.iter()
                            .map(|v| v.as_str().unwrap_or("").to_string())
                            .collect()
                    })
                    .unwrap_or_default()
            };
            let before = names(&t);
            let was = t
                .get("root\\app\\preset")
                .map(|n| n.value.to_string())
                .unwrap_or_default();
            println!("current preset: {was}");
            println!(
                "empty slots before: {}",
                before.iter().filter(|n| n.is_empty()).count()
            );
            let target = match rest.first() {
                Some(t) => Some(t.parse::<usize>().map_err(|_| {
                    stomp_core::Error::Rejected("SLOT must be a number (from 0)".into())
                })?),
                None => None,
            };
            let (slot, _) = if cmd == "new-preset" {
                c.new_preset(&mut t, name, target)?
            } else {
                c.store_preset(&mut t, name, target)?
            };
            // Read the list back fresh from the pedal rather than trusting what was just recorded.
            let after = names(&c.browse("root\\presets")?);
            println!(
                "stored {name:?}: the pedal reports it in slot {slot} (slot numbers start at 0)"
            );
            for (i, (a, b)) in before.iter().zip(after.iter()).enumerate() {
                if a != b {
                    println!("  slot {i}: {a:?} -> {b:?}");
                }
            }
            println!("active preset now: {}", c.read_value("root\\app\\preset")?);
        }
        ("firmware-update", [file, rest @ ..]) => {
            // `check` as the last word only looks: the file, and whether the pedal is in update mode. Nothing is sent.
            let check_only = rest.first().is_some_and(|r| r == "check");
            if !check_only && !(allow_write && experimental) {
                eprintln!("refusing: firmware-update installs firmware and is untried on a pedal with this program; pass --allow-write --experimental (or `check` to look only)");
                std::process::exit(3);
            }
            let image = std::fs::read(file)
                .map_err(|e| stomp_core::Error::Rejected(format!("cannot read {file}: {e}")))?;
            stomp_core::client::firmware_update::check_image(&image)?;
            let t = c.browse("root")?;
            let update_mode = stomp_core::client::firmware_update::in_update_mode(&t);
            println!(
                "{} bytes, looks like a firmware image; the pedal {} in update mode",
                image.len(),
                if update_mode { "is" } else { "is NOT" }
            );
            if check_only {
                return Ok(());
            }
            let mut last = usize::MAX;
            c.firmware_update_with(&t, &image, &mut |done, total| {
                let pct = done * 100 / total.max(1);
                if pct / 5 != last {
                    last = pct / 5;
                    println!("{pct:3}%  {done} of {total} bytes");
                }
            })?;
            println!("all {} bytes were taken. Switch the pedal off, wait ten seconds, switch it on, then check with `stompctl info`.", image.len());
        }
        ("send-ir", [file, name, slot]) => {
            if !(allow_write && experimental) {
                eprintln!("refusing: send-ir writes an IR slot and is unconfirmed on the pedal; pass --allow-write --experimental");
                std::process::exit(3);
            }
            let slot: usize = slot.parse().map_err(|_| {
                stomp_core::Error::Rejected("SLOT must be a number (from 0)".into())
            })?;
            let wav = std::fs::read(file)
                .map_err(|e| stomp_core::Error::Rejected(format!("cannot read {file}: {e}")))?;
            let mut t = c.browse("root")?;
            let changes = c.upload_ir(&mut t, slot, name, &wav)?;
            // Read the list back fresh from the pedal rather than trusting what was just recorded.
            let back = c.browse(stomp_core::irfile::IR_LIST)?;
            let held = back
                .get(stomp_core::irfile::IR_LIST)
                .and_then(|n| n.value.as_array().and_then(|a| a.get(slot)).cloned());
            println!(
                "uploaded {name:?} to IR slot {slot}; {} change(s) seen",
                changes.len()
            );
            println!("the pedal now lists slot {slot} as {held:?}");
        }
        ("select-model", [path, name, rest @ ..]) => {
            if !(allow_write && experimental) {
                eprintln!("refusing: select-model chooses a model on the pedal and is unconfirmed there; pass --allow-write --experimental");
                std::process::exit(3);
            }
            // Choose NAME, read it back from the pedal, then put the original back (nothing is saved to a preset).
            let mut t = c.browse("root")?;
            let original = c.read_value(path)?;
            c.select_model(&mut t, path, name)?;
            let held = c.read_value(path)?;
            println!("asked for {name:?}; the pedal now holds {held}");
            if rest.first().is_some_and(|r| r == "keep") {
                println!("left selected (not saved to the preset); original was {original}");
            } else if let Some(orig) = original.as_str() {
                c.select_model(&mut t, path, orig)?;
                println!("restored; the pedal holds {}", c.read_value(path)?);
            }
            if held.as_str() != Some(name.as_str()) {
                eprintln!("MISMATCH: the pedal did not hold the model");
                std::process::exit(4);
            }
        }
        ("rename-model-long", [which, slot, name]) => {
            if !(allow_write && experimental) {
                eprintln!("refusing: this edits the pedal's model lists and is unconfirmed there; pass --allow-write --experimental");
                std::process::exit(3);
            }
            // Finds where the pedal's name limit is: the app keeps to 32 characters, this allows up to 127.
            let list = model_list(which)?;
            let slot: usize = slot
                .parse()
                .map_err(|_| stomp_core::Error::Rejected("SLOT must be a number".into()))?;
            let mut t = c.browse(list)?;
            c.rename_model_max(&mut t, list, slot, name, 127)?;
            let back = c.browse(list)?;
            let held = back
                .strings(list)
                .and_then(|l| l.get(slot).cloned())
                .unwrap_or_default();
            println!(
                "sent {} characters; the pedal now lists slot {slot} with {} characters",
                name.len(),
                held.len()
            );
            println!("it reads back as {held:?}");
        }
        ("pull-model", [which, slot, rest @ ..]) => {
            let list = model_list(which)?;
            let slot: usize = slot
                .parse()
                .map_err(|_| stomp_core::Error::Rejected("SLOT must be a number".into()))?;
            let t = c.browse(list)?;
            let name = t
                .strings(list)
                .and_then(|l| l.get(slot).cloned())
                .filter(|n| !n.is_empty())
                .ok_or_else(|| {
                    stomp_core::Error::Rejected(format!("{which} slot {slot} is empty"))
                })?;
            let bytes = c.download_model(&t, list, slot, &mut |_, _| {})?;
            let file = rest
                .first()
                .cloned()
                .unwrap_or_else(|| format!("{name}.nam"));
            std::fs::write(&file, &bytes)
                .map_err(|e| stomp_core::Error::Rejected(format!("cannot write {file}: {e}")))?;
            println!("copied {name:?} ({} bytes) to {file}", bytes.len());
        }
        ("rename-model" | "delete-model" | "move-model", [which, args @ ..]) => {
            if !(allow_write && experimental) {
                eprintln!("refusing: this edits the pedal's model lists and is unconfirmed there; pass --allow-write --experimental");
                std::process::exit(3);
            }
            let list = model_list(which)?;
            let num = |s: Option<&String>| -> stomp_core::Result<usize> {
                s.and_then(|s| s.parse().ok())
                    .ok_or_else(|| stomp_core::Error::Rejected("a slot number is missing".into()))
            };
            let mut t = c.browse(list)?;
            match cmd.as_str() {
                "rename-model" => {
                    let name = args
                        .get(1)
                        .ok_or_else(|| stomp_core::Error::Rejected("NAME is missing".into()))?;
                    c.rename_model(&mut t, list, num(args.first())?, name)?;
                }
                "delete-model" => c.delete_model(&mut t, list, num(args.first())?)?,
                _ => c.move_model(&mut t, list, num(args.first())?, num(args.get(1))?)?,
            }
            let back = c.browse(list)?;
            println!(
                "done; the list now reads {:?}",
                back.strings(list)
                    .unwrap_or_default()
                    .iter()
                    .enumerate()
                    .filter(|(_, n)| !n.is_empty())
                    .map(|(i, n)| format!("{i}:{n}"))
                    .collect::<Vec<_>>()
            );
        }
        ("send-model", [which, files @ ..]) if !files.is_empty() => {
            if !(allow_write && experimental) {
                eprintln!("refusing: send-model writes NAM model slots and is unconfirmed on the pedal; pass --allow-write --experimental");
                std::process::exit(3);
            }
            let list = match which.as_str() {
                "amp" => stomp_core::namfile::NAM_AMP_LIST,
                "drive" => stomp_core::namfile::NAM_DRIVE_LIST,
                _ => {
                    return Err(stomp_core::Error::Rejected(
                        "the first word must be amp or drive".into(),
                    ))
                }
            };
            for file in files {
                let nam = std::fs::read(file)
                    .map_err(|e| stomp_core::Error::Rejected(format!("cannot read {file}: {e}")))?;
                let name = std::path::Path::new(file)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("model")
                    .to_string();
                // Read the list fresh each time: the next empty slot is whatever the pedal says it is.
                let mut t = c.browse(list)?;
                let slot = t
                    .strings(list)
                    .and_then(|l| l.iter().position(|n| n.is_empty()))
                    .ok_or_else(|| stomp_core::Error::Rejected(format!("no empty {which} slot")))?;
                let started = std::time::Instant::now();
                let changes =
                    c.upload_model_with(&mut t, list, slot, &name, &nam, &mut |_, _| {})?;
                let back = c.browse(list)?;
                let held = back.strings(list).and_then(|l| l.get(slot).cloned());
                println!(
                    "uploaded {name:?} to {which} slot {slot} in {:.1}s; {} change(s) seen; the pedal now lists it as {held:?}",
                    started.elapsed().as_secs_f32(),
                    changes.len()
                );
            }
        }
        _ => usage(),
    }
    Ok(())
}

fn model_list(which: &str) -> stomp_core::Result<&'static str> {
    match which {
        "amp" => Ok(stomp_core::namfile::NAM_AMP_LIST),
        "drive" => Ok(stomp_core::namfile::NAM_DRIVE_LIST),
        "ir" => Ok(stomp_core::irfile::IR_LIST),
        _ => Err(stomp_core::Error::Rejected(
            "the list must be amp, drive or ir".into(),
        )),
    }
}

/// `--wifi` alone is `Some(None)`; `--wifi HOST:PORT` is `Some(Some(..))` (a following word that
/// looks like a command is left alone); absent is `None`.
fn take_opt_or_flag(args: &mut Vec<String>, f: &str) -> Option<Option<String>> {
    let i = args.iter().position(|a| a == f)?;
    args.remove(i);
    if args
        .get(i)
        .is_some_and(|a| a.contains(':') && !a.contains('\\'))
    {
        Some(Some(args.remove(i)))
    } else {
        Some(None)
    }
}

fn take_flag(args: &mut Vec<String>, f: &str) -> bool {
    let n = args.len();
    args.retain(|a| a != f);
    args.len() != n
}
fn take_opt(args: &mut Vec<String>, f: &str) -> Option<String> {
    let i = args.iter().position(|a| a == f)?;
    args.remove(i);
    (i < args.len()).then(|| args.remove(i))
}
fn trunc(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(n).collect::<String>())
    }
}
/// Don't print the whole device id by default.
fn mask(id: &str) -> String {
    let n = id.chars().count();
    if n > 4 {
        format!("…{}", id.chars().skip(n - 4).collect::<String>())
    } else {
        id.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn flags_and_options_are_taken_out_of_the_args() {
        let mut a = v(&["--allow-write", "info"]);
        assert!(take_flag(&mut a, "--allow-write"));
        assert!(!take_flag(&mut a, "--allow-write"));
        assert_eq!(a, v(&["info"]));

        let mut a = v(&["--port", "/dev/x", "info"]);
        assert_eq!(take_opt(&mut a, "--port").as_deref(), Some("/dev/x"));
        assert_eq!(a, v(&["info"]));
        assert_eq!(take_opt(&mut a, "--port"), None);
        let mut a = v(&["info", "--port"]); // option without a value
        assert_eq!(take_opt(&mut a, "--port"), None);
    }

    #[test]
    fn wifi_takes_an_address_but_not_a_command_or_a_path() {
        let mut a = v(&["--wifi", "10.0.0.2:5555", "info"]);
        assert_eq!(
            take_opt_or_flag(&mut a, "--wifi"),
            Some(Some("10.0.0.2:5555".into()))
        );
        assert_eq!(a, v(&["info"]));
        let mut a = v(&["--wifi", "info"]);
        assert_eq!(take_opt_or_flag(&mut a, "--wifi"), Some(None));
        assert_eq!(a, v(&["info"]));
        let mut a = v(&["--wifi", "read", "root\\a:b"]);
        assert_eq!(take_opt_or_flag(&mut a, "--wifi"), Some(None));
        let mut a = v(&["info"]);
        assert_eq!(take_opt_or_flag(&mut a, "--wifi"), None);
    }

    #[test]
    fn long_text_is_cut_and_ids_are_masked() {
        assert_eq!(trunc("short", 10), "short");
        assert_eq!(trunc("abcdef", 3), "abc…");
        assert_eq!(mask("abcdef123"), "…f123");
        assert_eq!(mask("abc"), "abc");
    }
}
