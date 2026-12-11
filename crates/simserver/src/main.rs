//! `stompsim`: a fake StompStation PRO on localhost TCP that LOGS every request.
//!
//! Point VoidX at it (mDNS announce, see docs/capture.md), edit things in VoidX, and read
//! the log to learn the exact wire requests. Unlike `SimDevice` it is deliberately permissive:
//! any `write` to an existing node is accepted so VoidX's UI keeps working, and unknown verbs
//! (`dread`, `list`, `upd`…; `dwrite` to the model and IR lists is acknowledged) are logged loudly and answered with an empty frame.

use serde_json::{json, Value};
use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use stomp_core::frame::{encode, lenient_json, split_lines, split_path_json, FrameReader};
use stomp_core::net::TcpTransport;
use stomp_core::{Transport, Tree};

const FIXTURE: &str = include_str!("../../../tests/fixtures/pro_tree.txt");
/// What a real pedal in update mode answers to `browse root` (read over USB 2026-12-08; identity, key and Wi-Fi
/// values replaced with fake ones). `--update-mode` serves it so VoidX offers its firmware update.
const UPDATE_MODE_FIXTURE: &str = include_str!("../../../tests/fixtures/pro_update_mode_tree.txt");

/// `--log-all`: also log reads and browses, which are skipped by default because VoidX sends so many.
static LOG_ALL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// `--supd-reply TEXT`: what the fake answers to `supd N`, `{}` standing for the request's argument. Unset means no
/// answer. The real pedal's answer is not known yet; this lets a guess be tried against VoidX without a pedal.
static SUPD_REPLY: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// `--supd-only` (with `--forward`): `supd` goes to the real pedal and its answer is logged, but any `upd` (the data)
/// is not forwarded and ends the session, so nothing is flashed.
static SUPD_ONLY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

struct Shared {
    tree: Mutex<Tree>,
    log: Mutex<std::fs::File>,
}

impl Shared {
    fn log(&self, msg: &str) {
        let d = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let s = d.as_secs() % 86_400;
        let line = format!(
            "{:02}:{:02}:{:02}.{:03}Z {msg}",
            s / 3600,
            (s / 60) % 60,
            s % 60,
            d.subsec_millis()
        );
        println!("{line}");
        if let Ok(mut f) = self.log.lock() {
            let _ = writeln!(f, "{line}");
        }
    }
}

fn clip(s: &str, n: usize) -> String {
    let e = s.escape_debug().to_string();
    let total = e.chars().count();
    if total <= n {
        e
    } else {
        format!(
            "{}…(+{} chars)",
            e.chars().take(n).collect::<String>(),
            total - n
        )
    }
}

/// Firmware update requests (`supd` start, `upd` data) are logged as their shape, not their bytes: the verb, the
/// whole length and the first 200 characters (the start request is JSON and short; a data chunk is long and is
/// vendor material that must not fill the log). `None` for any other line.
fn describe_update(line: &str) -> Option<String> {
    let verb = ["supd", "upd"]
        .into_iter()
        .find(|v| line.strip_prefix(v).is_some_and(|r| r.starts_with(' ')))?;
    Some(format!(
        "FWUPDATE {verb}: {} chars, starts {}",
        line.chars().count(),
        clip(line.get(verb.len() + 1..).unwrap_or(""), 200)
    ))
}

/// What the log shows for a request line.
fn rx_text(line: &str) -> String {
    describe_update(line).unwrap_or_else(|| clip(line, 4000))
}

/// Handle one request line; returns response lines.
fn handle_line(sh: &Shared, line: &str) -> Vec<String> {
    let mut tree = sh.tree.lock().unwrap();
    let Some((verb, rest)) = line.split_once(' ') else {
        sh.log(&format!("!! MALFORMED line: {}", clip(line, 300)));
        return vec![];
    };
    match verb {
        "browse" => tree.subtree(rest).map(|n| n.to_line()).collect(),
        "read" => tree
            .subtree(rest)
            .map(|n| format!("{}:{}", n.path, json!({ "value": n.value })))
            .collect(),
        "write" => {
            let (path, body) = split_path_json(rest);
            let value: Option<Value> = body
                .and_then(|b| lenient_json(b).ok())
                .and_then(|v| v.get("value").cloned());
            let kind = tree.get(path).map(|n| {
                n.meta
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("?")
                    .to_string()
            });
            match (kind, value) {
                (Some(k), Some(v)) => {
                    sh.log(&format!(
                        ">> WRITE [{k}] {path} = {}",
                        clip(&v.to_string(), 2000)
                    ));
                    tree.set_value(path, v.clone());
                    vec![format!("{path}:{}", json!({ "value": v }))]
                }
                (None, _) => {
                    sh.log(&format!(
                        "!! WRITE to UNKNOWN node {path}: {}",
                        clip(body.unwrap_or(""), 500)
                    ));
                    vec![]
                }
                (_, None) => {
                    sh.log(&format!(
                        "!! WRITE with no value {path}: {}",
                        clip(body.unwrap_or(""), 500)
                    ));
                    vec![]
                }
            }
        }
        "dwrite" => {
            let (path, body) = split_path_json(rest);
            match stomp_core::sim::model_dwrite(&mut tree, path, body) {
                Some(ack) => {
                    sh.log(&format!(
                        ">> DWRITE {path} {}",
                        clip(body.unwrap_or(""), 400)
                    ));
                    vec![format!("dwrite {ack}")]
                }
                None => {
                    sh.log(&format!(
                        "!! UNHANDLED dwrite (not a model or IR list): {}",
                        clip(line, 3000)
                    ));
                    vec![]
                }
            }
        }
        "supd" | "upd" => {
            // the real answers are unknown (firmware-update-capture.md, stage 1): unanswered unless `--supd-reply` guesses one
            sh.log(&format!(
                "!! UNHANDLED {}",
                describe_update(line).unwrap_or_default()
            ));
            match (verb, SUPD_REPLY.get()) {
                ("supd", Some(r)) => {
                    sh.log(&format!(">> guessed reply to supd: {}", clip(r, 200)));
                    vec![r.replace("{}", rest)]
                }
                _ => vec![],
            }
        }
        "token" => {
            sh.log(&format!(">> TOKEN {}", clip(rest, 200)));
            vec![format!("{line} y")]
        }
        other => {
            sh.log(&format!(
                "!! UNHANDLED verb '{other}': {}",
                clip(line, 3000)
            ));
            vec![]
        }
    }
}

fn serve(sh: Arc<Shared>, mut stream: TcpStream) {
    let peer = stream
        .peer_addr()
        .map(|p| p.to_string())
        .unwrap_or_default();
    let mut reader = FrameReader::new();
    let mut buf = [0u8; 8192];
    let mut announced = false;
    loop {
        let n = match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        let Ok(frames) = reader.push(&buf[..n]) else {
            break;
        };
        for frame in frames {
            if !announced {
                sh.log(&format!("== session from {peer}"));
                announced = true;
            }
            let lines = split_lines(&frame);
            let quiet = !LOG_ALL.load(std::sync::atomic::Ordering::Relaxed)
                && lines
                    .iter()
                    .all(|l| l.starts_with("read ") || l.starts_with("browse "));
            if !quiet {
                for l in &lines {
                    sh.log(&format!("RX {}", rx_text(l)));
                }
            }
            let resp: Vec<String> = lines.iter().flat_map(|l| handle_line(&sh, l)).collect();
            if !quiet && !resp.is_empty() {
                sh.log(&format!(
                    "TX {} line(s), first: {}",
                    resp.len(),
                    clip(&resp[0], 160)
                ));
            }
            if stream.write_all(&encode(&[resp.join("\r\n")])).is_err() {
                return;
            }
        }
    }
    if announced {
        sh.log(&format!("== session closed {peer}"));
    }
}

/// A line that touches the system area (Wi-Fi name and password, licence key, device id) is never logged.
fn redact(line: &str) -> String {
    if line.to_ascii_lowercase().contains("root\\sys")
        || line.to_ascii_lowercase().contains("root\\\\sys")
    {
        "<redacted: system area>".into()
    } else {
        rx_text(line)
    }
}

/// Recording proxy (`--forward HOST:PORT`): everything VoidX sends goes to the REAL pedal unchanged and
/// the pedal's answer goes back, so VoidX behaves normally while the exact requests (and the first line of
/// each answer) are logged. It writes to the real pedal whatever VoidX asks: use it only for what the user
/// would do in VoidX anyway.
fn serve_forward(
    sh: Arc<Shared>,
    mut stream: TcpStream,
    fwd: Arc<Mutex<Box<dyn Transport + Send>>>,
) {
    let peer = stream
        .peer_addr()
        .map(|p| p.to_string())
        .unwrap_or_default();
    let mut reader = FrameReader::new();
    let mut buf = [0u8; 8192];
    sh.log(&format!("== proxy session from {peer}"));
    loop {
        let n = match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        let Ok(frames) = reader.push(&buf[..n]) else {
            break;
        };
        for frame in frames {
            let lines: Vec<String> = split_lines(&frame).iter().map(|l| l.to_string()).collect();
            let quiet = !LOG_ALL.load(std::sync::atomic::Ordering::Relaxed)
                && lines
                    .iter()
                    .all(|l| l.starts_with("read ") || l.starts_with("browse "));
            if !quiet {
                for l in &lines {
                    sh.log(&format!("RX {}", redact(l)));
                }
            }
            if SUPD_ONLY.load(std::sync::atomic::Ordering::Relaxed)
                && lines.iter().any(|l| l.starts_with("upd "))
            {
                sh.log("!! BLOCKED upd (--supd-only): not forwarded, session ended");
                return;
            }
            let resp = match fwd.lock().unwrap().request(&lines) {
                Ok(r) => r,
                Err(e) => {
                    sh.log(&format!("!! pedal error: {e}"));
                    return;
                }
            };
            if !quiet {
                let first = resp.split("\r\n").next().unwrap_or("");
                sh.log(&format!("TX pedal answered: {}", redact(first)));
            }
            if stream.write_all(&encode(&[resp])).is_err() {
                return;
            }
        }
    }
    sh.log(&format!("== proxy session closed {peer}"));
}

/// `--port N` and `--log PATH`; `None` for anything else (the caller prints usage).
fn parse_args(args: impl Iterator<Item = String>) -> Option<(u16, String)> {
    let mut port = 5555u16;
    let mut log_path = "traces/capture.log".to_string();
    let mut it = args;
    while let Some(a) = it.next() {
        match a.as_str() {
            "--port" => port = it.next().and_then(|v| v.parse().ok()).unwrap_or(port),
            "--log" => log_path = it.next().unwrap_or(log_path),
            _ => return None,
        }
    }
    Some((port, log_path))
}

/// Remove `--forward VALUE` from `argv` and return the value.
/// Remove a bare flag from `argv`; true if it was there.
fn take_flag(argv: &mut Vec<String>, flag: &str) -> bool {
    let n = argv.len();
    argv.retain(|a| a != flag);
    argv.len() != n
}

fn take_forward(argv: &mut Vec<String>) -> Option<String> {
    take_value(argv, "--forward")
}

/// Remove `FLAG VALUE` from `argv` and return the value.
fn take_value(argv: &mut Vec<String>, flag: &str) -> Option<String> {
    argv.iter().position(|a| a == flag).and_then(|i| {
        let v = argv.get(i + 1).cloned();
        argv.drain(i..(i + 2).min(argv.len()));
        v
    })
}

// coverage: main() only opens the log file, binds the port and accepts connections forever; it
// never returns, so a test cannot run it to completion. Everything it calls is unit tested.
fn main() {
    let mut argv: Vec<String> = std::env::args().skip(1).collect();
    let forward = take_forward(&mut argv);
    let update_mode = take_flag(&mut argv, "--update-mode");
    SUPD_ONLY.store(
        take_flag(&mut argv, "--supd-only"),
        std::sync::atomic::Ordering::Relaxed,
    );
    if let Some(r) = take_value(&mut argv, "--supd-reply") {
        let _ = SUPD_REPLY.set(r);
    }
    LOG_ALL.store(
        take_flag(&mut argv, "--log-all"),
        std::sync::atomic::Ordering::Relaxed,
    );
    let Some((port, log_path)) = parse_args(argv.into_iter()) else {
        eprintln!(
            "usage: stompsim [--port 5555] [--log traces/capture.log] [--forward usb|PORT_PATH|PEDAL_HOST:PORT] [--update-mode] [--log-all] [--supd-reply TEXT] [--supd-only]"
        );
        std::process::exit(2);
    };
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .expect("open log file");
    let sh = Arc::new(Shared {
        tree: Mutex::new(
            Tree::from_browse(if update_mode {
                UPDATE_MODE_FIXTURE
            } else {
                FIXTURE
            })
            .expect("fixture"),
        ),
        log: Mutex::new(file),
    });
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("bind 127.0.0.1");
    sh.log(&format!(
        "stompsim listening on 127.0.0.1:{port}, logging to {log_path}"
    ));
    if update_mode {
        sh.log("UPDATE MODE: serving the tree a pedal in update mode shows; supd/upd are logged and not answered");
    }
    let fwd = forward.map(|a| {
        // `usb` = the first StompStation serial port, `/dev/...` (or COMn) = that port, anything else HOST:PORT
        let t: Box<dyn Transport + Send> = if a == "usb" {
            Box::new(stomp_core::serial::SerialTransport::open_first().expect("open the pedal's USB port"))
        } else if a.starts_with('/') || a.to_ascii_uppercase().starts_with("COM") {
            Box::new(stomp_core::serial::SerialTransport::open(&a).expect("open the pedal's USB port"))
        } else {
            Box::new(TcpTransport::connect(&a).expect("connect to the pedal given with --forward"))
        };
        sh.log("RECORDING PROXY: VoidX's requests go to the real pedal and are logged (system area redacted)");
        Arc::new(Mutex::new(t))
    });
    for s in listener.incoming().flatten() {
        let sh = sh.clone();
        match fwd.clone() {
            Some(f) => std::thread::spawn(move || serve_forward(sh, s, f)),
            None => std::thread::spawn(move || serve(sh, s)),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_update_mode_tree_looks_like_a_pedal_waiting_for_firmware() {
        let t = Tree::from_browse(UPDATE_MODE_FIXTURE).unwrap();
        let v = |p: &str| t.get(p).map(|n| n.value.to_string());
        assert_eq!(v("root\\sys\\_ver").as_deref(), Some("\"Update Mode\""));
        assert!(t.get("root\\sys\\_upd").is_some());
        assert!(Tree::from_browse(FIXTURE)
            .unwrap()
            .get("root\\sys\\_upd")
            .is_none());
        // secrets from the real read were replaced
        for p in [
            "root\\sys\\key",
            "root\\sys\\wifi\\password",
            "root\\sys\\_id",
        ] {
            assert!(v(p).unwrap().contains("FAKE-"), "{p}");
        }
    }

    #[test]
    fn a_bare_flag_is_taken_out_of_the_args() {
        let mut a: Vec<String> = ["--port", "1", "--update-mode"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert!(take_flag(&mut a, "--update-mode"));
        assert_eq!(a, ["--port", "1"]);
        assert!(!take_flag(&mut a, "--update-mode"));
    }

    #[test]
    fn firmware_update_lines_are_logged_as_shape_not_bytes() {
        let start = describe_update("supd {\"size\":1234}").unwrap();
        assert!(start.starts_with("FWUPDATE supd: 18 chars"), "{start}");
        let chunk = format!("upd {}", "A".repeat(10_000));
        let d = describe_update(&chunk).unwrap();
        assert!(d.starts_with("FWUPDATE upd: 10004 chars"), "{d}");
        assert!(d.len() < 400, "{}", d.len());
        // the proxy path and the plain path agree, and other lines are untouched
        assert_eq!(redact(&chunk), d);
        assert_eq!(describe_update("read root\\x"), None);
        assert_eq!(describe_update("updx 1"), None);
    }

    struct Failing;
    impl Transport for Failing {
        fn request(&mut self, _: &[String]) -> stomp_core::Result<String> {
            Err(stomp_core::Error::Protocol("pedal gone".into()))
        }
    }

    #[test]
    fn the_forward_option_is_taken_out_of_the_args() {
        let mut a: Vec<String> = ["--port", "1", "--forward", "usb", "--log", "x"]
            .iter()
            .map(|x| x.to_string())
            .collect();
        assert_eq!(take_forward(&mut a).as_deref(), Some("usb"));
        assert_eq!(a, ["--port", "1", "--log", "x"]);
        assert_eq!(take_forward(&mut a), None);
        // a trailing `--forward` with no value is dropped and gives nothing
        let mut a = vec!["--forward".to_string()];
        assert_eq!(take_forward(&mut a), None);
        assert!(a.is_empty());
    }

    #[test]
    fn an_oversized_frame_ends_the_session_and_a_dead_pedal_ends_the_proxy_session() {
        use std::io::Write as _;
        for proxy in [false, true] {
            let (sh, path) = shared("bad");
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = l.local_addr().unwrap();
            let sh2 = sh.clone();
            let th = std::thread::spawn(move || {
                let (st, _) = l.accept().unwrap();
                if proxy {
                    let f: Arc<Mutex<Box<dyn Transport + Send>>> =
                        Arc::new(Mutex::new(Box::new(Failing)));
                    serve_forward(sh2, st, f);
                } else {
                    serve(sh2, st);
                }
            });
            let mut c = std::net::TcpStream::connect(addr).unwrap();
            if proxy {
                // a normal request, but the pedal behind the proxy fails
                c.write_all(&encode(&["write root\\x:{}".to_string()]))
                    .unwrap();
            } else {
                let _ = c.write_all(&vec![b'a'; 5 * 1024 * 1024]);
            }
            th.join().unwrap();
            if proxy {
                let log = std::fs::read_to_string(&path).unwrap();
                assert!(log.contains("!! pedal error"), "{log}");
            }
            drop(path);
        }
    }

    /// A log file with a unique name that is removed when the returned path is dropped.
    fn shared(name: &str) -> (Arc<Shared>, tempfile::TempPath) {
        let (file, path) = tempfile::Builder::new()
            .prefix(&format!("stompsim-test-{name}-"))
            .suffix(".log")
            .tempfile()
            .unwrap()
            .into_parts();
        let sh = Arc::new(Shared {
            tree: Mutex::new(Tree::from_browse(FIXTURE).unwrap()),
            log: Mutex::new(file),
        });
        (sh, path)
    }

    fn s(x: &str) -> String {
        x.to_string()
    }

    #[test]
    fn args_are_parsed_or_refused() {
        let a = |v: &[&str]| parse_args(v.iter().map(|x| x.to_string()));
        assert_eq!(a(&[]), Some((5555, "traces/capture.log".into())));
        assert_eq!(
            a(&["--port", "7000", "--log", "x.log"]),
            Some((7000, "x.log".into()))
        );
        // an unparsable port keeps the default
        assert_eq!(a(&["--port", "abc"]).unwrap().0, 5555);
        assert_eq!(a(&["--port"]).unwrap().0, 5555);
        assert_eq!(a(&["--log"]).unwrap().1, "traces/capture.log");
        assert_eq!(a(&["--bogus"]), None);
    }

    #[test]
    fn long_text_is_clipped_and_escaped() {
        assert_eq!(clip("a\nb", 10), "a\\nb");
        assert_eq!(clip("abcdef", 3), "abc…(+3 chars)");
    }

    #[test]
    fn requests_are_answered_and_logged() {
        let (sh, path) = shared("lines");
        assert!(handle_line(&sh, "browse root\\app\\gate").len() > 1);
        assert_eq!(handle_line(&sh, "read root\\app\\gate\\on_off").len(), 1);
        // a write to an existing node is accepted and visible to the next read
        let w = handle_line(&sh, "write root\\app\\gate\\on_off:{\"value\":\"ON\"}");
        assert_eq!(w, vec![s("root\\app\\gate\\on_off:{\"value\":\"ON\"}")]);
        assert!(handle_line(&sh, "read root\\app\\gate\\on_off")[0].contains("ON"));
        // problems are logged and answered with nothing
        assert!(handle_line(&sh, "write root\\nope:{\"value\":1}").is_empty());
        assert!(handle_line(&sh, "write root\\app\\gate\\on_off").is_empty());
        assert!(handle_line(&sh, "garbage").is_empty());
        assert!(handle_line(&sh, "dread root").is_empty());
        let ack = handle_line(
            &sh,
            "dwrite root\\nam_amp:{\"index\":10,\"chunk\":0,\"value\":\"4142\"}",
        );
        assert_eq!(
            ack,
            vec![s("dwrite root\\nam_amp:{\"chunk\":0,\"index\":10}")]
        );
        assert!(handle_line(&sh, "dwrite root\\nope:{\"index\":1,\"chunk\":0}").is_empty());
        assert_eq!(handle_line(&sh, "token abc"), vec![s("token abc y")]);
        let log = std::fs::read_to_string(&path).unwrap();
        for needle in [
            ">> WRITE [",
            "!! WRITE to UNKNOWN node",
            "!! WRITE with no value",
            "!! MALFORMED line",
            "!! UNHANDLED verb 'dread'",
            ">> DWRITE root\\nam_amp",
            "!! UNHANDLED dwrite (not a model or IR list)",
            ">> TOKEN abc",
        ] {
            assert!(log.contains(needle), "{needle} missing from {log}");
        }
        drop(path);
    }

    #[test]
    fn a_session_over_tcp_is_served_and_logged() {
        let (sh, path) = shared("tcp");
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let sh2 = sh.clone();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            serve(sh2, stream);
        });
        {
            let mut t = TcpTransport::connect(&addr).unwrap();
            // quiet reads are not logged; a write and an unknown verb are
            assert!(t
                .request(&[s("read root\\sys\\_name")])
                .unwrap()
                .contains("StompStation"));
            let r = t
                .request(&[
                    s("write root\\app\\gate\\on_off:{\"value\":\"ON\"}"),
                    s("zap root"),
                ])
                .unwrap();
            assert!(r.contains("ON"));
        } // dropping the transport closes the socket and ends the session
        server.join().unwrap();
        let log = std::fs::read_to_string(&path).unwrap();
        assert!(log.contains("== session from"));
        assert!(log.contains("RX write root"));
        assert!(log.contains("TX 1 line(s)"));
        assert!(log.contains("== session closed"));
        assert!(!log.contains("RX read"));
        drop(path);
    }

    #[test]
    fn the_recording_proxy_forwards_unchanged_logs_requests_and_hides_the_system_area() {
        // `pedal` is a stompsim standing in for the real pedal; `proxy` sits in front of it
        let (pedal_sh, pedal_log) = shared("pedal");
        let pedal = TcpListener::bind("127.0.0.1:0").unwrap();
        let pedal_addr = pedal.local_addr().unwrap().to_string();
        let pedal_thread = std::thread::spawn(move || {
            let (stream, _) = pedal.accept().unwrap();
            serve(pedal_sh, stream);
        });
        let (sh, path) = shared("proxy");
        let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
        let proxy_addr = proxy.local_addr().unwrap().to_string();
        let fwd: Arc<Mutex<Box<dyn Transport + Send>>> = Arc::new(Mutex::new(Box::new(
            TcpTransport::connect(&pedal_addr).unwrap(),
        )));
        let sh2 = sh.clone();
        let proxy_thread = std::thread::spawn(move || {
            let (stream, _) = proxy.accept().unwrap();
            serve_forward(sh2, stream, fwd);
        });
        {
            let mut t = TcpTransport::connect(&proxy_addr).unwrap();
            // answers come from the pedal, unchanged
            assert!(t
                .request(&[s("read root\\sys\\_name")])
                .unwrap()
                .contains("StompStation"));
            let r = t
                .request(&[s(
                    "write root\\app\\preset:{\"value\":\"New One\",\"save\":\"save\"}",
                )])
                .unwrap();
            assert!(r.contains("New One"), "{r}");
            t.request(&[s(
                "write root\\sys\\wifi\\password:{\"value\":\"hunter2hunter2\"}",
            )])
            .unwrap();
        }
        proxy_thread.join().unwrap();
        pedal_thread.join().unwrap();
        let log = std::fs::read_to_string(&path).unwrap();
        assert!(log.contains("RX write root\\\\app\\\\preset"), "{log}");
        assert!(log.contains("save"), "{log}");
        assert!(log.contains("TX pedal answered"), "{log}");
        assert!(!log.contains("RX read"), "reads are quiet");
        assert!(
            !log.contains("hunter2"),
            "secrets never reach the log: {log}"
        );
        assert!(log.contains("<redacted: system area>"));
        drop((path, pedal_log));
    }

    #[test]
    fn supd_only_forwards_the_start_and_blocks_the_data() {
        use std::sync::atomic::Ordering::Relaxed;
        let (pedal_sh, pedal_path) = shared("pedal2");
        let pedal = TcpListener::bind("127.0.0.1:0").unwrap();
        let pedal_addr = pedal.local_addr().unwrap().to_string();
        let pedal_thread = std::thread::spawn(move || {
            let (stream, _) = pedal.accept().unwrap();
            serve(pedal_sh, stream);
        });
        let (sh, path) = shared("proxy2");
        let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
        let proxy_addr = proxy.local_addr().unwrap().to_string();
        let fwd: Arc<Mutex<Box<dyn Transport + Send>>> = Arc::new(Mutex::new(Box::new(
            TcpTransport::connect(&pedal_addr).unwrap(),
        )));
        let sh2 = sh.clone();
        SUPD_ONLY.store(true, Relaxed);
        let proxy_thread = std::thread::spawn(move || {
            let (stream, _) = proxy.accept().unwrap();
            serve_forward(sh2, stream, fwd);
        });
        {
            let mut t = TcpTransport::connect(&proxy_addr).unwrap();
            t.request(&[s("supd 1234")]).unwrap();
            // the data is refused: the proxy ends the session, so this request gets no answer
            assert!(t.request(&[s("upd AAAA")]).is_err());
        }
        proxy_thread.join().unwrap();
        SUPD_ONLY.store(false, Relaxed);
        let log = std::fs::read_to_string(&path).unwrap();
        assert!(log.contains("FWUPDATE supd: 9 chars"), "{log}");
        assert!(log.contains("BLOCKED upd"), "{log}");
        drop(pedal_thread);
        let pedal_log = std::fs::read_to_string(&pedal_path).unwrap();
        assert!(
            !pedal_log.contains("FWUPDATE upd:"),
            "the pedal never saw the data: {pedal_log}"
        );
    }
}
