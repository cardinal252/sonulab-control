//! Evidence for issue #41 (session lifecycle reliability). Each claim gets a test that must FAIL on the
//! current code before any fix is taken; they were red on `main` before the lifecycle fixes in this branch
//! and now pin them. The problems they cover were first raised by sly76690's R02 series
//! (sly76690/sonulab-control#4).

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
    // What a disconnect and a connect do: change the generation and put another session in the slot.
    state.1.fetch_add(2, Ordering::SeqCst);
    *held = Some(Session {
        source: "replacement".into(),
        ..session_on(Box::new(Silent))
    });
    drop(held);
    rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let ran_on = cmd.join().unwrap();
    assert!(
        !matches!(&ran_on, Ok(Some(source)) if source == "replacement"),
        "a command queued for the old session ran on the replacement"
    );
}

/// Claim: disconnect returns promptly even when a request is stuck on the link. Today it waits for the
/// device lock, so a stuck request holds the Disconnect button (and window close) hostage.
#[test]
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

/// Records every frame and the number of times it was dropped.
struct Recorder {
    frames: Arc<Mutex<Vec<String>>>,
    dropped: Arc<AtomicBool>,
}

impl Transport for Recorder {
    fn request(&mut self, lines: &[String]) -> stomp_core::Result<String> {
        self.frames.lock().unwrap().extend(lines.iter().cloned());
        Ok(String::new())
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        self.dropped.store(true, Ordering::SeqCst);
    }
}

fn recorded() -> (Session, Arc<Mutex<Vec<String>>>, Arc<AtomicBool>) {
    let frames = Arc::new(Mutex::new(Vec::new()));
    let dropped = Arc::new(AtomicBool::new(false));
    let mut s = session_on(Box::new(Recorder {
        frames: frames.clone(),
        dropped: dropped.clone(),
    }));
    s.broken = false;
    (s, frames, dropped)
}

/// Claim: pressing Disconnect while a connect is still opening must not leave a live session behind.
/// Today disconnect finds an empty slot and returns, then the opener publishes a session: the UI says
/// idle while the backend still holds the pedal.
#[test]
fn disconnect_during_connect_leaves_no_live_session() {
    let state = Arc::new(AppState::default());
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let opener = {
        let state = state.clone();
        std::thread::spawn(move || {
            connect_with(&state, &TunerPoll::default(), || {
                entered_tx.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
                open_session("sim", None)
            })
        })
    };
    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    disconnect_in(&state).unwrap();
    release_tx.send(()).unwrap();
    let _ = opener.join().unwrap();
    assert!(
        state.0.lock().unwrap().is_none(),
        "a session was published after the user disconnected"
    );
}

/// Guard: reconnecting straight after a disconnect works, and connect closes the session it replaces.
#[test]
fn reconnect_after_disconnect_and_replacement_closes_the_old_session() {
    let state = AppState::default();
    let poll = TunerPoll::default();
    connect_in(&state, &poll, "sim", None).unwrap();
    disconnect_in(&state).unwrap();
    assert!(state.0.lock().unwrap().is_none());
    disconnect_in(&state).unwrap(); // idempotent
    let (old, _, dropped) = recorded();
    *state.0.lock().unwrap() = Some(old);
    connect_in(&state, &poll, "sim", None).unwrap();
    assert!(
        dropped.load(Ordering::SeqCst),
        "replaced transport was not dropped"
    );
    assert!(state.0.lock().unwrap().is_some());
}

/// Guard: a healthy session with the tuner on gets exactly one tuner-off write on close; a broken one
/// gets nothing (it would block on a dead link).
#[test]
fn close_writes_tuner_off_once_for_healthy_and_nothing_for_broken() {
    let (mut s, frames, _) = recorded();
    s.tree.set_value(TUNER_ON, Value::String("ON".into()));
    close_session(Some(s));
    let sent = frames.lock().unwrap().clone();
    assert_eq!(sent.len(), 1, "{sent:?}");
    assert!(
        sent[0].contains(TUNER_ON) && sent[0].contains("OFF"),
        "{sent:?}"
    );

    let (mut s, frames, dropped) = recorded();
    s.tree.set_value(TUNER_ON, Value::String("ON".into()));
    s.broken = true;
    close_session(Some(s));
    assert!(frames.lock().unwrap().is_empty());
    assert!(dropped.load(Ordering::SeqCst));

    let (s, frames, _) = recorded(); // tuner off: nothing to switch off
    close_session(Some(s));
    assert!(frames.lock().unwrap().is_empty());
}

/// Claim: a connection the pedal closed is a dead link and must retire the session.
/// Today a closed TCP socket is reported as `Protocol`, which `note_link` ignores.
#[test]
fn a_closed_tcp_connection_is_reported_as_a_dead_link() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let server = std::thread::spawn(move || drop(listener.accept().unwrap()));
    let mut t = stomp_core::net::TcpTransport::connect(&addr).unwrap();
    server.join().unwrap();
    let e = t.request(&["read root".to_string()]).unwrap_err();
    let mut s = session_on(Box::new(Silent));
    s.broken = false;
    note_link(&mut s, e);
    assert!(s.broken, "a closed connection did not retire the session");
}

/// Stress: connects, disconnects and commands from several threads must never deadlock or panic, and
/// the slot must end in a consistent state. A watchdog fails the test instead of hanging CI.
#[test]
fn concurrent_connect_disconnect_and_commands_do_not_deadlock() {
    let state = Arc::new(AppState::default());
    let poll = Arc::new(TunerPoll::default());
    let (done_tx, done_rx) = mpsc::channel();
    let mut workers = Vec::new();
    for id in 0..6u32 {
        let (state, poll, done) = (state.clone(), poll.clone(), done_tx.clone());
        workers.push(std::thread::spawn(move || {
            for i in 0..40 {
                match (id + i) % 3 {
                    0 => {
                        let _ = connect_guarded(&poll.1, || {
                            connect_in(&state, &poll, "sim", None).map(|_| ())
                        });
                    }
                    1 => {
                        let _ = disconnect_in(&state);
                    }
                    _ => {
                        let _ = with_state(&state, |s| Ok(s.map(|s| s.source.len())));
                    }
                }
            }
            done.send(()).unwrap();
        }));
    }
    for _ in 0..6 {
        done_rx
            .recv_timeout(Duration::from_secs(60))
            .expect("deadlock: a worker did not finish");
    }
    for w in workers {
        w.join().unwrap();
    }
    assert!(state.0.lock().is_ok(), "slot lock poisoned");
}

/// Hardware (read-only, USB, nothing else connected): connect and disconnect repeatedly, and cancel a
/// connect part way. Afterwards no session may be left behind and a fresh connect must still work.
/// Run: `cargo test -p stompstation-control real_pedal_connect -- --ignored --nocapture`
#[test]
#[ignore = "needs a real pedal on USB; reads only"]
fn real_pedal_connect_disconnect_cycles_and_cancelled_connect() {
    let state = Arc::new(AppState::default());
    let poll = Arc::new(TunerPoll::default());
    for _ in 0..10 {
        connect_in(&state, &poll, "usb", None).expect("connect over USB");
        with_state(&state, |s| {
            Ok(s.expect("session").tree.get("root\\app").is_some())
        })
        .unwrap();
        disconnect_in(&state).unwrap();
        assert!(state.0.lock().unwrap().is_none());
    }
    for delay_ms in [20u64, 150, 400] {
        let opener = {
            let (state, poll) = (state.clone(), poll.clone());
            std::thread::spawn(move || connect_in(&state, &poll, "usb", None).map(|_| ()))
        };
        std::thread::sleep(Duration::from_millis(delay_ms));
        disconnect_in(&state).unwrap();
        let _ = opener.join().unwrap();
        assert!(
            state.0.lock().unwrap().is_none(),
            "a session survived a disconnect at {delay_ms} ms"
        );
    }
    connect_in(&state, &poll, "usb", None).expect("connect after the cancelled ones");
    disconnect_in(&state).unwrap();
}
