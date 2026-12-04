//! Tauri shell: owns the device session and exposes read-only commands to the UI.
//! All protocol logic lives in `stomp-core`; this file is glue.

use serde::Serialize;
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
#[cfg(not(target_os = "android"))]
use stomp_core::ble::BleTransport;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
use stomp_core::serial::SerialTransport;
use stomp_core::tuner::note_from_freq;
use stomp_core::{Client, SimDevice, Transport, Tree};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

const SIM_TREE: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

type Boxed = Box<dyn Transport + Send>;

struct Session {
    client: Client<Boxed>,
    tree: Tree,
    /// "usb", "ble" or "sim". Unconfirmed protocol features (save, preset reorder) are sim-only.
    source: String,
    /// Mirrors the UI's "Enable editing" lock; every write command refuses while it is off.
    editing: bool,
}

#[derive(Default)]
struct AppState(Mutex<Option<Session>>);

#[derive(Serialize)]
struct NodeDto {
    path: String,
    meta: Value,
}

#[derive(Serialize)]
struct Snapshot {
    source: String,
    name: String,
    version: String,
    nodes: Vec<NodeDto>,
}

#[derive(Serialize, Debug)]
struct ValueChange {
    path: String,
    value: Value,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Connect to the pedal over USB (`usb`), Bluetooth LE (`ble`) or to the built-in simulator (`sim`).
#[tauri::command]
async fn connect(source: String, state: State<'_, AppState>) -> Result<Snapshot, String> {
    let transport: Boxed = match source.as_str() {
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        "usb" => Box::new(SerialTransport::open_first().map_err(err)?),
        #[cfg(any(target_os = "ios", target_os = "android"))]
        "usb" => return Err("USB serial is not available on this platform".into()),
        #[cfg(not(target_os = "android"))]
        "ble" => Box::new(BleTransport::connect_first().map_err(err)?),
        #[cfg(target_os = "android")]
        "ble" => return Err("Bluetooth is not available on this platform".into()),
        "sim" => Box::new(SimDevice::from_browse(SIM_TREE).map_err(err)?),
        other => return Err(format!("unknown source: {other}")),
    };
    let mut client = Client::new(transport);
    let info = client.info().map_err(err)?;
    let tree = client.browse("root").map_err(err)?;
    let nodes = tree
        .iter()
        .map(|n| NodeDto {
            path: n.path.clone(),
            meta: n.meta.clone(),
        })
        .collect();
    *state.0.lock().map_err(err)? = Some(Session {
        client,
        tree,
        source: source.clone(),
        editing: false,
    });
    Ok(Snapshot {
        source,
        name: info.name,
        version: info.version,
        nodes,
    })
}

/// Re-read the live values under `root\app` and return only what changed.
#[tauri::command]
async fn refresh(state: State<'_, AppState>) -> Result<Vec<ValueChange>, String> {
    let mut guard = state.0.lock().map_err(err)?;
    let s = guard.as_mut().ok_or("not connected")?;
    let changes = s
        .client
        .refresh_changes(&mut s.tree, "root\\app")
        .map_err(err)?;
    Ok(changes
        .into_iter()
        .map(|(path, value)| ValueChange { path, value })
        .collect())
}

/// One tick of the tuner: a single batched `read root\settings\tuner` (frequency, level, reference,
/// power), with the note and cents worked out here so the UI only has to draw them.
#[derive(Serialize, Clone, Debug, PartialEq)]
struct TunerSample {
    freq: f64,
    level: f64,
    on: bool,
    note: Option<String>,
    midi: Option<i32>,
    octave: Option<i32>,
    cents: Option<f64>,
}

fn tuner_sample_in(session: Option<&mut Session>) -> Result<TunerSample, String> {
    let s = session.ok_or("not connected")?;
    s.client
        .refresh_changes(&mut s.tree, "root\\settings\\tuner")
        .map_err(err)?;
    let num = |p: &str| s.tree.get(p).and_then(|n| n.value.as_f64()).unwrap_or(0.0);
    let freq = num("root\\settings\\tuner\\tuner\\_freq");
    let level = num(TUNER_LEVEL);
    let ref_hz = s
        .tree
        .get(TUNER_REF)
        .and_then(|n| n.value.as_str().and_then(|v| v.parse::<f64>().ok()))
        .unwrap_or(440.0);
    let on = s
        .tree
        .get(TUNER_ON)
        .and_then(|n| n.value.as_str().map(|v| v == "ON"))
        == Some(true);
    let r = note_from_freq(freq, ref_hz);
    Ok(TunerSample {
        freq,
        level,
        on,
        note: r.as_ref().map(|r| r.name.to_string()),
        midi: r.as_ref().map(|r| r.midi),
        octave: r.as_ref().map(|r| r.octave),
        cents: r.as_ref().map(|r| r.cents),
    })
}

/// Generation counter: starting or stopping the tuner poll bumps it and the old thread exits.
#[derive(Default)]
struct TunerPoll(AtomicU64);

/// Poll rate while the tuner view is open (~30 Hz, one request per tick).
const TUNER_TICK: Duration = Duration::from_millis(33);

/// Start the tuner poll on a background thread; samples arrive as `tuner` events.
#[tauri::command]
async fn start_tuner(app: AppHandle, poll: State<'_, TunerPoll>) -> Result<(), String> {
    let gen = poll.0.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        let mut next = Instant::now();
        loop {
            let poll = app.state::<TunerPoll>();
            if poll.0.load(Ordering::SeqCst) != gen {
                return;
            }
            let sample = {
                let state = app.state::<AppState>();
                let mut guard = match state.0.lock() {
                    Ok(g) => g,
                    Err(_) => return,
                };
                tuner_sample_in(guard.as_mut())
            };
            match sample {
                Ok(s) => {
                    let _ = app.emit("tuner", s);
                }
                Err(e) => {
                    let _ = app.emit("tuner-error", e);
                    return;
                }
            }
            next += TUNER_TICK;
            let now = Instant::now();
            if next > now {
                std::thread::sleep(next - now);
            } else {
                next = now; // the device is slower than the tick: run flat out, no backlog
            }
        }
    });
    Ok(())
}

#[tauri::command]
async fn stop_tuner(poll: State<'_, TunerPoll>) -> Result<(), String> {
    poll.0.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

/// Never leave the pedal in tuner mode: write OFF if the tree says it is on. Best effort (the
/// connection may already be gone), and the only write this does is the tuner power.
fn tuner_off_in(session: Option<&mut Session>) {
    if let Some(s) = session {
        let on = s
            .tree
            .get(TUNER_ON)
            .and_then(|n| n.value.as_str().map(|v| v == "ON"));
        if on == Some(true) {
            let _ = s
                .client
                .write_checked(&mut s.tree, TUNER_ON, &Value::String("OFF".into()));
        }
    }
}

fn require_editing(s: &Session) -> Result<(), String> {
    if s.editing {
        Ok(())
    } else {
        Err("editing is not enabled".into())
    }
}

fn changes(list: Vec<(String, Value)>) -> Vec<ValueChange> {
    list.into_iter()
        .map(|(path, value)| ValueChange { path, value })
        .collect()
}

fn editable(session: Option<&mut Session>) -> Result<&mut Session, String> {
    let s = session.ok_or("not connected")?;
    require_editing(s)?;
    Ok(s)
}

/// Switching preset is a performance action (like the pedal's footswitches), so it
/// does not need the editing lock.
fn select_preset_in(session: Option<&mut Session>, name: &str) -> Result<Vec<ValueChange>, String> {
    let s = session.ok_or("not connected")?;
    Ok(changes(
        s.client.select_preset(&mut s.tree, name).map_err(err)?,
    ))
}

fn set_chain_in(session: Option<&mut Session>, value: &Value) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    Ok(changes(
        s.client.set_chain(&mut s.tree, value).map_err(err)?,
    ))
}

/// Saving writes the preset slot: simulator-only until the protocol is confirmed.
fn save_preset_in(session: Option<&mut Session>) -> Result<(), String> {
    let s = editable(session)?;
    if s.source != "sim" {
        return Err("saving presets is only available in the simulator for now".into());
    }
    s.client.save_preset(&s.tree).map_err(err)
}

/// Preset reorder (`dmove`): its reply is an unconfirmed guess, so simulator-only.
fn move_preset_in(
    session: Option<&mut Session>,
    from: usize,
    to: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    if s.source != "sim" {
        return Err("reordering presets is only available in the simulator for now".into());
    }
    s.client.move_preset(&mut s.tree, from, to).map_err(err)?;
    let v = s
        .tree
        .get("root\\presets")
        .map(|n| n.value.clone())
        .unwrap_or(Value::Null);
    Ok(vec![ValueChange {
        path: "root\\presets".into(),
        value: v,
    }])
}

/// Model/IR pickers: the write format is assumed from the preset plist and unconfirmed, so
/// simulator-only until the user opts in.
fn select_model_in(
    session: Option<&mut Session>,
    path: &str,
    name: &str,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    if s.source != "sim" {
        return Err("changing models is only available in the simulator for now".into());
    }
    Ok(changes(
        s.client
            .select_model(&mut s.tree, path, name)
            .map_err(err)?,
    ))
}

#[tauri::command]
async fn select_model(
    path: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<Vec<ValueChange>, String> {
    select_model_in(state.0.lock().map_err(err)?.as_mut(), &path, &name)
}

#[tauri::command]
async fn set_editing(on: bool, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(s) = state.0.lock().map_err(err)?.as_mut() {
        s.editing = on;
    }
    Ok(())
}

#[tauri::command]
async fn select_preset(
    name: String,
    state: State<'_, AppState>,
) -> Result<Vec<ValueChange>, String> {
    select_preset_in(state.0.lock().map_err(err)?.as_mut(), &name)
}

#[tauri::command]
async fn set_chain(value: Value, state: State<'_, AppState>) -> Result<Vec<ValueChange>, String> {
    set_chain_in(state.0.lock().map_err(err)?.as_mut(), &value)
}

#[tauri::command]
async fn save_preset(state: State<'_, AppState>) -> Result<(), String> {
    save_preset_in(state.0.lock().map_err(err)?.as_mut())
}

#[tauri::command]
async fn move_preset(
    from: usize,
    to: usize,
    state: State<'_, AppState>,
) -> Result<Vec<ValueChange>, String> {
    move_preset_in(state.0.lock().map_err(err)?.as_mut(), from, to)
}

/// Validate (stomp-core's `validate_write`), write, and return the value the device reports.
/// Rejected writes never reach the device.
/// The only tuner writes: power and reference pitch. They work on hardware and while the editing
/// lock is on (the tuner is a performance tool, like switching presets).
const TUNER_ON: &str = "root\\settings\\tuner\\on_off";
const TUNER_REF: &str = "root\\settings\\tuner\\tuner\\ref";
const TUNER_LEVEL: &str = "root\\settings\\tuner\\tuner\\lvl";

fn write_in(
    session: Option<&mut Session>,
    path: &str,
    value: &Value,
) -> Result<ValueChange, String> {
    let s = session.ok_or("not connected")?;
    if path != TUNER_ON && path != TUNER_REF {
        require_editing(s)?;
    }
    let reported = s
        .client
        .write_checked(&mut s.tree, path, value)
        .map_err(err)?;
    Ok(ValueChange {
        path: path.to_string(),
        value: reported,
    })
}

/// Write one parameter. Only float/enum/simple item nodes outside `root\sys` and
/// `root\presets` are accepted; see `Tree::validate_write`.
#[tauri::command]
async fn write_value(
    path: String,
    value: Value,
    state: State<'_, AppState>,
) -> Result<ValueChange, String> {
    let mut guard = state.0.lock().map_err(err)?;
    write_in(guard.as_mut(), &path, &value)
}

#[tauri::command]
async fn disconnect(state: State<'_, AppState>, poll: State<'_, TunerPoll>) -> Result<(), String> {
    poll.0.fetch_add(1, Ordering::SeqCst);
    let mut guard = state.0.lock().map_err(err)?;
    tuner_off_in(guard.as_mut());
    *guard = None;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .manage(TunerPoll::default())
        .on_window_event(|window, event| {
            // Closing or quitting: stop polling and make sure the tuner is off.
            if matches!(
                event,
                WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed
            ) {
                let app = window.app_handle();
                app.state::<TunerPoll>().0.fetch_add(1, Ordering::SeqCst);
                if let Ok(mut g) = app.state::<AppState>().0.lock() {
                    tuner_off_in(g.as_mut());
                };
            }
        })
        .invoke_handler(tauri::generate_handler![
            connect,
            refresh,
            start_tuner,
            stop_tuner,
            write_value,
            set_editing,
            select_preset,
            select_model,
            set_chain,
            save_preset,
            move_preset,
            disconnect
        ])
        .run(tauri::generate_context!())
        .expect("error while running StompStation Control");
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn session() -> Session {
        let mut client: Client<Boxed> =
            Client::new(Box::new(SimDevice::from_browse(SIM_TREE).unwrap()));
        let tree = client.browse("root").unwrap();
        Session {
            client,
            tree,
            source: "sim".into(),
            editing: true,
        }
    }

    #[test]
    fn not_connected_is_rejected() {
        assert_eq!(
            write_in(None, "root\\app\\gate\\on_off", &json!("ON")).unwrap_err(),
            "not connected"
        );
    }

    #[test]
    fn accepted_write_updates_session_tree_and_returns_device_value() {
        let mut s = session();
        let r = write_in(Some(&mut s), "root\\app\\gate\\on_off", &json!("ON")).unwrap();
        assert_eq!(
            (r.path.as_str(), r.value),
            ("root\\app\\gate\\on_off", json!("ON"))
        );
        assert_eq!(
            s.tree.get("root\\app\\gate\\on_off").unwrap().value,
            json!("ON")
        );
        assert_eq!(
            s.client.read_value("root\\app\\gate\\on_off").unwrap(),
            json!("ON")
        );
    }

    #[test]
    fn rejections() {
        let mut s = session();
        for (p, v) in [
            ("root\\app\\gate\\threshold", json!(1e9)),
            ("root\\app\\gate\\on_off", json!("MAYBE")),
            ("root\\sys\\_name", json!("x")),
            ("root\\presets", json!([])),
            ("root\\app\\router", json!([])),
            ("root\\app\\preset", json!("x")),
            ("root\\nope", json!(1)),
        ] {
            assert!(write_in(Some(&mut s), p, &v).is_err(), "{p}");
        }
    }

    #[test]
    fn writes_are_refused_while_editing_is_off() {
        let mut s = session();
        s.editing = false;
        assert_eq!(
            write_in(Some(&mut s), "root\\app\\gate\\on_off", &json!("ON")).unwrap_err(),
            "editing is not enabled"
        );
        // switching preset is not an edit, so it works while the lock is on
        assert!(select_preset_in(Some(&mut s), "Ambient Clean - CR").is_ok());
        let chain = s.tree.get("root\\app\\router").unwrap().value.clone();
        assert!(set_chain_in(Some(&mut s), &chain).is_err());
        assert!(save_preset_in(Some(&mut s)).is_err());
        assert!(move_preset_in(Some(&mut s), 0, 1).is_err());
    }

    #[test]
    fn preset_and_chain_commands_work_in_the_simulator() {
        let mut s = session();
        let ch = select_preset_in(Some(&mut s), "Arena Rock Stereo - CR").unwrap();
        assert!(ch.iter().any(|c| c.path == "root\\app\\router"));
        assert!(select_preset_in(Some(&mut s), "Nope").is_err());
        let moved = stomp_core::Chain::from_tree(&s.tree)
            .unwrap()
            .moved(8, 4)
            .unwrap();
        let ch = set_chain_in(Some(&mut s), &moved.to_value()).unwrap();
        assert_eq!(ch[0].value, moved.to_value());
        assert!(save_preset_in(Some(&mut s)).is_ok());
        assert!(move_preset_in(Some(&mut s), 0, 1).is_ok());
    }

    #[test]
    fn models_can_be_chosen_in_the_simulator_but_not_on_usb() {
        let mut s = session();
        let ch = select_model_in(Some(&mut s), "root\\app\\amp\\model", "CR - Cali").unwrap();
        assert_eq!(ch[0].value, json!("CR - Cali"));
        assert!(select_model_in(Some(&mut s), "root\\app\\amp\\model", "Nope").is_err());
        s.source = "usb".into();
        assert!(
            select_model_in(Some(&mut s), "root\\app\\amp\\model", "CR - Cali")
                .unwrap_err()
                .contains("simulator")
        );
        s.source = "sim".into();
        s.editing = false;
        assert!(select_model_in(Some(&mut s), "root\\app\\amp\\model", "CR - Cali").is_err());
    }

    #[test]
    fn tuner_power_and_reference_work_on_usb_and_while_locked_but_nothing_else_does() {
        let mut s = session();
        s.source = "usb".into();
        s.editing = false; // the padlock is on
        assert_eq!(
            write_in(Some(&mut s), TUNER_ON, &json!("ON"))
                .unwrap()
                .value,
            json!("ON")
        );
        assert_eq!(
            write_in(Some(&mut s), TUNER_REF, &json!("438"))
                .unwrap()
                .value,
            json!("438")
        );
        // every other write is still refused while locked, and read-only tuner values never go out
        assert!(write_in(Some(&mut s), "root\\app\\gate\\threshold", &json!(-40.0)).is_err());
        assert!(write_in(
            Some(&mut s),
            "root\\settings\\tuner\\tuner\\lvl",
            &json!(-3.0)
        )
        .is_err());
        s.editing = true;
        assert!(write_in(
            Some(&mut s),
            "root\\settings\\tuner\\tuner\\_freq",
            &json!(5.0)
        )
        .is_err());
        assert!(write_in(Some(&mut s), TUNER_REF, &json!("439")).is_err());
        assert!(write_in(Some(&mut s), TUNER_REF, &json!(438)).is_err());
    }

    #[test]
    fn closing_or_losing_the_session_writes_off_if_the_tuner_is_on() {
        let mut s = session();
        write_in(Some(&mut s), TUNER_ON, &json!("ON")).unwrap();
        tuner_off_in(Some(&mut s));
        assert_eq!(s.tree.get(TUNER_ON).unwrap().value, json!("OFF"));
        // already off: nothing happens; no session: nothing happens
        tuner_off_in(Some(&mut s));
        tuner_off_in(None);
    }

    #[test]
    fn tuner_sample_gives_note_and_cents_and_the_poll_is_fast_enough() {
        let mut s = session();
        write_in(Some(&mut s), TUNER_REF, &json!("440")).unwrap();
        let first = tuner_sample_in(Some(&mut s)).unwrap();
        assert_eq!(first.note, None); // no signal in the fixture
        let n = 500;
        let t0 = Instant::now();
        for _ in 0..n {
            tuner_sample_in(Some(&mut s)).unwrap();
        }
        let hz = n as f64 / t0.elapsed().as_secs_f64();
        eprintln!("simulator tuner poll: {hz:.0} reads/s");
        assert!(hz > 100.0, "simulator poll too slow: {hz}");
    }

    #[test]
    fn save_and_preset_reorder_are_refused_on_real_hardware() {
        let mut s = session();
        s.source = "usb".into();
        assert!(save_preset_in(Some(&mut s))
            .unwrap_err()
            .contains("simulator"));
        assert!(move_preset_in(Some(&mut s), 0, 1)
            .unwrap_err()
            .contains("simulator"));
        // preset select and chain writes stay available behind the editing lock
        assert!(select_preset_in(Some(&mut s), "Arena Rock Stereo - CR").is_ok());
    }
}
