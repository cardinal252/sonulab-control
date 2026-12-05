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
         write PATH JSON           write a verified value (needs --allow-write; no chain, sys or settings)\n\n\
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
        _ => usage(),
    }
    Ok(())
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
