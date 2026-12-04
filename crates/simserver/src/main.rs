//! `stompsim`: a fake StompStation PRO on localhost TCP that LOGS every request.
//!
//! Point VoidX at it (mDNS announce, see docs/capture.md), edit things in VoidX, and read
//! the log to learn the exact wire requests. Unlike `SimDevice` it is deliberately permissive:
//! any `write` to an existing node is accepted so VoidX's UI keeps working, and unknown verbs
//! (`dread`, `dwrite`, `list`, `upd`…) are logged loudly and answered with an empty frame.

use serde_json::{json, Value};
use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use stomp_core::frame::{encode, lenient_json, split_lines, split_path_json, FrameReader};
use stomp_core::Tree;

const FIXTURE: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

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
            let quiet = lines
                .iter()
                .all(|l| l.starts_with("read ") || l.starts_with("browse "));
            if !quiet {
                for l in &lines {
                    sh.log(&format!("RX {}", clip(l, 4000)));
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

fn main() {
    let mut port = 5555u16;
    let mut log_path = "traces/capture.log".to_string();
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        match a.as_str() {
            "--port" => port = it.next().and_then(|v| v.parse().ok()).unwrap_or(port),
            "--log" => log_path = it.next().unwrap_or(log_path),
            _ => {
                eprintln!("usage: stompsim [--port 5555] [--log traces/capture.log]");
                std::process::exit(2);
            }
        }
    }
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .expect("open log file");
    let sh = Arc::new(Shared {
        tree: Mutex::new(Tree::from_browse(FIXTURE).expect("fixture")),
        log: Mutex::new(file),
    });
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("bind 127.0.0.1");
    sh.log(&format!(
        "stompsim listening on 127.0.0.1:{port}, logging to {log_path}"
    ));
    for s in listener.incoming().flatten() {
        let sh = sh.clone();
        std::thread::spawn(move || serve(sh, s));
    }
}
