//! The loopback redirect that receives the OAuth code after the user signs in in their browser.

use super::*;
pub(super) const PAGE_OK: &str = "<!doctype html><meta charset=utf-8><title>Signed in</title><body style=\"font:16px system-ui;margin:3em\"><h2>You are signed in to TONE3000</h2><p>You can close this tab and go back to StompStation Control.</p>";
pub(super) const PAGE_FAIL: &str = "<!doctype html><meta charset=utf-8><title>Not signed in</title><body style=\"font:16px system-ui;margin:3em\"><h2>TONE3000 did not sign you in</h2><p>Go back to StompStation Control and try again.</p>";

pub(super) fn reply(s: &mut TcpStream, status: &str, body: &str) {
    let _ = write!(s, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}", body.len());
}

pub(super) fn serve_one(mut s: TcpStream, state: &str) -> Option<Callback> {
    let _ = s.set_nonblocking(false);
    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
    let mut buf = [0u8; 8192];
    let mut n = 0;
    while n < buf.len() {
        match s.read(&mut buf[n..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => {
                n += k;
                if buf[..n].windows(2).any(|w| w == b"\r\n") {
                    break;
                }
            }
        }
    }
    let head = String::from_utf8_lossy(&buf[..n]);
    let line = head.lines().next().unwrap_or("");
    match parse_callback(line, state) {
        Some(cb) => {
            let ok = cb.error.is_none() && (cb.code.is_some() || cb.canceled);
            reply(&mut s, "200 OK", if ok { PAGE_OK } else { PAGE_FAIL });
            Some(cb)
        }
        None => {
            reply(&mut s, "404 Not Found", PAGE_FAIL);
            None
        }
    }
}

pub(super) fn wait_for_callback(
    l: &TcpListener,
    state: &str,
    cancel: &AtomicBool,
    timeout: Duration,
) -> Result<Callback, String> {
    l.set_nonblocking(true).map_err(|e| e.to_string())?;
    let start = std::time::Instant::now();
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("Sign-in cancelled.".into());
        }
        if start.elapsed() > timeout {
            return Err("Sign-in timed out. Try again.".into());
        }
        match l.accept() {
            Ok((s, _)) => {
                if let Some(cb) = serve_one(s, state) {
                    return Ok(cb);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50))
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}
