//! Evidence for issue #41 (session lifecycle reliability). Each claim gets a test that must FAIL on the
//! current code before any fix is taken. Red tests are `#[ignore]`d so CI stays green; run them with
//! `cargo test -p stompstation-control lifecycle_proof -- --ignored` to see them fail. Remove the `ignore`
//! in the same change that makes one pass. Guards (not ignored) pin behaviour that must not regress.

use super::*;
use std::sync::mpsc;
use std::sync::Arc;

/// A transport that reports it is inside a request, then blocks until released.
struct Gated {
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
}

impl Transport for Gated {
    fn request(&mut self, _: &[String]) -> stomp_core::Result<String> {
        let _ = self.entered.send(());
        let _ = self.release.recv_timeout(Duration::from_secs(10));
        Err(stomp_core::Error::Timeout)
    }
}

/// A transport that never answers a thing; used for sessions that must not be spoken to.
struct Silent;

impl Transport for Silent {
    fn request(&mut self, _: &[String]) -> stomp_core::Result<String> {
        Err(stomp_core::Error::Timeout)
    }
}

fn session_on(transport: Boxed) -> Session {
    let (sim, _) = open_session("sim", None).expect("simulator session");
    Session {
        client: Client::new(transport),
        tree: sim.tree,
        source: "sim".into(),
        editing: true,
        broken: true, // keeps close_session from writing a tuner-off to the fake
    }
}

/// Claim: a command queued behind the device lock must not run on a connection that replaced the one
/// it was submitted for. Today it runs on whatever session is in the slot when it gets the lock.
#[test]
#[ignore = "red: no session identity on queued commands (issue #41)"]
fn queued_command_does_not_run_on_a_replacement_session() {
    let state = Arc::new(AppState::default());
    *state.0.lock().unwrap() = Some(session_on(Box::new(Silent)));

    let held = state.0.lock().unwrap(); // a device request is in flight
    let (tx, rx) = mpsc::channel();
    let state2 = state.clone();
    let cmd = std::thread::spawn(move || {
        let r = with_state(&state2, |s| Ok(s.map(|s| s.source.clone())));
        tx.send(()).unwrap();
        r
    });
    std::thread::sleep(Duration::from_millis(100));
    let mut held = held;
    *held = Some(Session {
        source: "replacement".into(),
        ..session_on(Box::new(Silent))
    });
    drop(held);
    rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let ran_on = cmd.join().unwrap().unwrap();
    assert_ne!(
        ran_on.as_deref(),
        Some("replacement"),
        "a command queued for the old session ran on the replacement"
    );
}

/// Claim: disconnect returns promptly even when a request is stuck on the link. Today it waits for the
/// device lock, so a stuck request holds the Disconnect button (and window close) hostage.
#[test]
#[ignore = "red: disconnect_in waits for the I/O lock (issue #41)"]
fn disconnect_returns_while_a_request_is_stuck() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let state = Arc::new(AppState::default());
    *state.0.lock().unwrap() = Some(session_on(Box::new(Gated {
        entered: entered_tx,
        release: release_rx,
    })));

    let busy = {
        let state = state.clone();
        std::thread::spawn(move || {
            with_state(&state, |s| {
                let _ = s.unwrap().client.read_value("root\\app\\preset");
                Ok(())
            })
        })
    };
    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();

    let (done_tx, done_rx) = mpsc::channel();
    let state2 = state.clone();
    let disconnecting = std::thread::spawn(move || {
        let _ = disconnect_in(&state2);
        done_tx.send(()).unwrap();
    });
    let returned = done_rx.recv_timeout(Duration::from_millis(500)).is_ok();
    release_tx.send(()).unwrap(); // always free the stuck request so the test cannot hang
    busy.join().unwrap().ok();
    disconnecting.join().unwrap();
    assert!(
        returned,
        "disconnect did not return while a request was stuck"
    );
}

/// Guard: only a dead or timed-out link retires a session. A refused write or a device error reply
/// must leave it usable. (Issue #41 notes sly76690/sonulab-control#4 would break this by treating every
/// `Protocol` error as a dead link; `Protocol` also carries "device error for <path>".)
#[test]
fn a_refused_or_device_error_reply_does_not_retire_the_session() {
    let mut s = session_on(Box::new(Silent));
    s.broken = false;
    for e in [
        stomp_core::Error::Protocol("device error for root\\app\\x: \"no\"".into()),
        stomp_core::Error::Rejected("locked".into()),
        stomp_core::Error::NotFound("root\\app\\x".into()),
    ] {
        note_link(&mut s, e);
        assert!(!s.broken, "session retired by a non-link error");
    }
    note_link(&mut s, stomp_core::Error::Timeout);
    assert!(s.broken, "a timeout must retire the session");
}
