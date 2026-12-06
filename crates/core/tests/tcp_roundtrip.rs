//! The TCP (Wi-Fi) transport against the simulator served over loopback.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::Duration;
use stomp_core::net::TcpTransport;
use stomp_core::{Client, SimDevice};

const FIXTURE: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

/// Serve a simulated pedal on a free loopback port; replies are written in odd-sized pieces so
/// frames arrive split across reads. `silent_after` stops answering after that many requests.
fn serve(chunk: usize, silent_after: Option<usize>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    std::thread::spawn(move || {
        let Ok((mut s, _)) = listener.accept() else {
            return;
        };
        let mut dev = SimDevice::from_browse(FIXTURE).unwrap();
        let (mut pending, mut buf, mut n) = (Vec::new(), [0u8; 4096], 0);
        loop {
            let Ok(k) = s.read(&mut buf) else { return };
            if k == 0 {
                return;
            }
            pending.extend_from_slice(&buf[..k]);
            while let Some(i) = pending.iter().position(|&b| b == 0) {
                let req: Vec<u8> = pending.drain(..=i).collect();
                n += 1;
                if silent_after.is_some_and(|m| n > m) {
                    continue;
                }
                let reply = dev.handle_frame(&String::from_utf8_lossy(&req[..i]));
                let mut out = reply.into_bytes();
                out.push(0);
                for piece in out.chunks(chunk) {
                    if s.write_all(piece).is_err() {
                        return;
                    }
                }
            }
        }
    });
    addr
}

#[test]
fn full_session_over_tcp() {
    let mut c = Client::new(TcpTransport::connect(&serve(1000, None)).unwrap());
    assert_eq!(c.info().unwrap().name, "StompStation PRO");
    let tree = c.browse("root").unwrap();
    assert_eq!(tree.len(), 635);
}

#[test]
fn a_reply_split_into_tiny_pieces_is_reassembled() {
    let mut c = Client::new(TcpTransport::connect(&serve(7, None)).unwrap());
    assert!(!c.info().unwrap().version.is_empty());
}

#[test]
fn a_silent_pedal_times_out_and_the_next_request_is_not_confused() {
    let mut t = TcpTransport::connect(&serve(4096, Some(1))).unwrap();
    t.set_idle_timeout(Duration::from_millis(300));
    let mut c = Client::new(t);
    assert!(c.read_value("root\\sys\\_name").is_ok());
    assert!(matches!(
        c.read_value("root\\sys\\_ver"),
        Err(stomp_core::Error::Timeout)
    ));
}

#[test]
fn nothing_listening_is_a_clear_error() {
    let port = {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let e = TcpTransport::connect(&format!("127.0.0.1:{port}"))
        .err()
        .unwrap();
    assert!(e.to_string().contains("could not connect"), "{e}");
}
