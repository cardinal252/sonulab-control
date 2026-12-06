//! Tauri shell: owns the device session and exposes read-only commands to the UI.
//! All protocol logic lives in `stomp-core`; this file is glue.

mod bridge;
mod tone3000;

use serde::Serialize;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
#[cfg(not(target_os = "android"))]
use stomp_core::ble::BleTransport;
use stomp_core::net::TcpTransport;
use stomp_core::policy::{TUNER_ON, TUNER_REF};
#[cfg(not(any(target_os = "ios", target_os = "android")))]
use stomp_core::serial::SerialTransport;
use stomp_core::tuner::note_from_freq;
use stomp_core::{
    hardware_write_allowed, Client, MidiMessage, SimDevice, Transport, Tree, WriteKind,
};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

const SIM_TREE: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

type Boxed = Box<dyn Transport + Send>;

struct Session {
    client: Client<Boxed>,
    tree: Tree,
    /// "usb", "ble", "wifi" or "sim". Unconfirmed protocol features are sim-only.
    source: String,
    /// Mirrors the UI's "Enable editing" lock; every write command refuses while it is off.
    editing: bool,
    /// Set when a read failed: the link is probably dead, so cleanup must not try to write to it
    /// (that would block until the transport times out).
    broken: bool,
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

#[derive(Serialize, Debug, Clone)]
struct ValueChange {
    path: String,
    value: Value,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Run blocking device work off the async runtime (serial/BLE calls can take seconds).
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

/// Run `f` on a blocking thread with the session (if any) locked.
async fn with_session<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(Option<&mut Session>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    blocking(move || with_state(&app.state::<AppState>(), f)).await
}

fn with_state<T>(
    state: &AppState,
    f: impl FnOnce(Option<&mut Session>) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state.0.lock().map_err(err)?;
    f(guard.as_mut())
}

/// Switch the pedal's tuner off (if on) and drop the session, releasing the connection.
fn close_session(mut old: Option<Session>) {
    tuner_off_in(old.as_mut());
}

/// How long to look for the pedal on the network before suggesting a manual address.
const DISCOVERY_WAIT: Duration = Duration::from_secs(5);

/// The address to use for Wi-Fi: the one the user typed, else the first pedal that announces itself.
fn wifi_address(address: Option<&str>) -> Result<String, String> {
    if let Some(a) = address.map(str::trim).filter(|a| !a.is_empty()) {
        return Ok(a.to_string());
    }
    // coverage: `discover` needs a pedal announcing itself over mDNS; `first_pedal` is tested.
    first_pedal(stomp_core::net::discover(DISCOVERY_WAIT).map_err(err)?)
}

fn first_pedal(found: Vec<stomp_core::net::Found>) -> Result<String, String> {
    found.into_iter().next().map(|f| f.address).ok_or_else(|| {
        "No pedal found on this network. Check that it is on the same Wi-Fi, or enter its address (like 192.168.1.20:5555)."
            .to_string()
    })
}

// coverage: the Tauri runtime glue (`connect`, `blocking`, `with_session`, the `#[tauri::command]`
// wrappers, `start_tuner`'s thread spawn, `run`) needs a live `AppHandle`/window; the logic they call is
// in the plain `*_in` / `*_loop` / `open_session` functions that the unit tests drive directly.
fn connect_blocking(
    app: &AppHandle,
    source: &str,
    address: Option<&str>,
) -> Result<Snapshot, String> {
    connect_in(
        &app.state::<AppState>(),
        &app.state::<TunerPoll>(),
        source,
        address,
    )
}

fn connect_in(
    state: &AppState,
    poll: &TunerPoll,
    source: &str,
    address: Option<&str>,
) -> Result<Snapshot, String> {
    // Release any previous session first: the pedal (BLE) accepts only one connection.
    poll.0.fetch_add(1, Ordering::SeqCst);
    let old = state.0.lock().map_err(err)?.take();
    close_session(old);

    let (session, snapshot) = open_session(source, address)?;
    *state.0.lock().map_err(err)? = Some(session);
    Ok(snapshot)
}

/// Open the transport for `source`, read the device info and tree, and build the session plus the
/// snapshot the UI gets.
fn open_session(source: &str, address: Option<&str>) -> Result<(Session, Snapshot), String> {
    let transport: Boxed = match source {
        // coverage: needs a real USB StompStation
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        "usb" => match address.map(str::trim).filter(|a| !a.is_empty()) {
            Some(port) => Box::new(SerialTransport::open(port).map_err(err)?),
            None => Box::new(SerialTransport::open_first().map_err(err)?),
        },
        #[cfg(any(target_os = "ios", target_os = "android"))]
        "usb" => return Err("USB serial is not available on this platform".into()),
        // coverage: needs a real Bluetooth adapter and pedal
        #[cfg(not(target_os = "android"))]
        "ble" => Box::new(BleTransport::connect_first().map_err(err)?),
        #[cfg(target_os = "android")]
        "ble" => return Err("Bluetooth is not available on this platform".into()),
        "wifi" => Box::new(TcpTransport::connect(&wifi_address(address)?).map_err(err)?),
        "sim" => Box::new(SimDevice::from_browse(SIM_TREE).map_err(err)?),
        other => return Err(format!("unknown source: {other}")),
    };
    let mut client = Client::new(transport);
    let info = client.info().map_err(err)?;
    let tree = client.browse("root").map_err(err)?;
    let nodes = snapshot_nodes(&tree);
    Ok((
        Session {
            client,
            tree,
            source: source.to_string(),
            editing: true,
            broken: false,
        },
        Snapshot {
            source: source.to_string(),
            name: info.name,
            version: info.version,
            nodes,
        },
    ))
}

/// Last four characters only, never a byte slice (ids are ASCII, but this must not panic on
/// anything else).
fn mask_tail(s: &str) -> String {
    let n = s.chars().count();
    if n == 0 {
        return String::new();
    }
    format!(
        "•••• {}",
        s.chars().skip(n.saturating_sub(4)).collect::<String>()
    )
}

/// Values that must never reach the webview or the IPC channel: the licence, key, password and
/// anything under `wifi`. The device id is sent masked (last four characters).
fn is_secret(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    p == "root\\sys\\key"
        || p == "root\\sys\\pwd"
        || p == "root\\sys\\_license"
        || p == "root\\sys\\wifi"
        || p.starts_with("root\\sys\\wifi\\")
}

/// The node list for the UI, with secrets stripped and the id masked. Names, version, arch and
/// author are kept.
fn snapshot_nodes(tree: &Tree) -> Vec<NodeDto> {
    tree.iter()
        .map(|n| {
            let mut meta = n.meta.clone();
            let lower = n.path.to_ascii_lowercase();
            let new = if is_secret(&n.path) {
                Some(Value::String(String::new()))
            } else if lower == "root\\sys\\_id" {
                Some(Value::String(mask_tail(n.value.as_str().unwrap_or(""))))
            } else {
                None
            };
            if let (Some(v), Some(m)) = (new, meta.as_object_mut()) {
                // `def` repeats the value on these nodes, so it is replaced too.
                for k in ["value", "def"] {
                    if m.contains_key(k) {
                        m.insert(k.into(), v.clone());
                    }
                }
            }
            NodeDto {
                path: n.path.clone(),
                meta,
            }
        })
        .collect()
}

/// A pedal the start screen found, with how to connect to it.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
struct Discovered {
    /// `usb`, `ble` or `wifi`: the `source` to pass to `connect`.
    source: String,
    name: String,
    /// The port path (`usb`) or `ip:port` (`wifi`) to pass as `address`; none for Bluetooth.
    address: Option<String>,
}

/// How long the network and Bluetooth scans listen.
const SCAN_WAIT: Duration = Duration::from_secs(3);

/// Look for pedals on USB ports and the local network at once, and over Bluetooth when asked. A transport
/// that is unavailable (no adapter, no network) just contributes nothing.
// coverage: needs real hardware or network announcements; the pieces are `find_ports`/`discover`/`scan`.
fn scan_devices(bluetooth: bool) -> Vec<Discovered> {
    let mut out = Vec::new();
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    for port in stomp_core::serial::find_ports().unwrap_or_default() {
        out.push(Discovered {
            source: "usb".into(),
            name: "StompStation PRO".into(),
            address: Some(port),
        });
    }
    let wifi = std::thread::spawn(|| stomp_core::net::discover(SCAN_WAIT).unwrap_or_default());
    // Bluetooth is only scanned on request: the first scan makes macOS ask for permission.
    #[cfg(not(target_os = "android"))]
    let ble = bluetooth
        .then(|| std::thread::spawn(|| stomp_core::ble::scan(SCAN_WAIT).unwrap_or_default()));
    for f in wifi.join().unwrap_or_default() {
        out.push(Discovered {
            source: "wifi".into(),
            name: f.name,
            address: Some(f.address),
        });
    }
    #[cfg(not(target_os = "android"))]
    for name in ble
        .map(|h| h.join().unwrap_or_default())
        .unwrap_or_default()
    {
        out.push(Discovered {
            source: "ble".into(),
            name,
            address: None,
        });
    }
    out
}

/// Should the start screen look over Bluetooth on its own? Yes in release builds on desktop and
/// iOS (the bundle carries the usage string, the system asks once). Debug builds are often
/// launched from another app (an IDE, Claude) whose permissions macOS checks instead, and an
/// unlisted Bluetooth request aborts the process, so they wait for the button. Android has no
/// Bluetooth path. `STOMPSTATION_BLUETOOTH=0|1` overrides.
fn bluetooth_default_for(env: Option<&str>, release: bool, android: bool) -> bool {
    match env {
        Some("1") => true,
        Some("0") => false,
        _ => release && !android,
    }
}

/// The largest file `save_export` writes (a backup of every preset is a few MB).
const MAX_EXPORT_BYTES: usize = 100_000_000;

/// A file name that is safe to create in a folder: no separators or control characters, no leading dots, bounded
/// length, `.json` kept. Returns `None` when nothing usable is left.
fn export_file_name(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.').trim();
    if cleaned.is_empty() {
        return None;
    }
    Some(cleaned.chars().take(120).collect())
}

#[cfg_attr(desktop, allow(dead_code))]
/// Create `dir/name` without overwriting anything: "name.json", then "name (2).json", "name (3).json" ...
fn create_unique(
    dir: &std::path::Path,
    name: &str,
    bytes: &[u8],
) -> Result<std::path::PathBuf, String> {
    use std::io::Write;
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for n in 1..1000 {
        let file = if n == 1 {
            name.to_string()
        } else {
            format!("{stem} ({n}){ext}")
        };
        let path = dir.join(&file);
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut f) => {
                f.write_all(bytes).map_err(|e| e.to_string())?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Too many files with that name.".into())
}

/// Save a text file the user asked for (a preset snapshot or backup). On desktop the system "Save as" dialog asks where,
/// starting in Downloads with `file_name`; the path comes from the dialog here in Rust, never from the page. Resolves to the
/// chosen path, or `None` when the user cancelled. Phones and tablets have no such dialog here: the file goes into Downloads
/// (or the documents folder), never overwriting.
#[tauri::command]
async fn save_export(
    app: AppHandle,
    file_name: String,
    contents: String,
) -> Result<Option<String>, String> {
    if contents.len() > MAX_EXPORT_BYTES {
        return Err("That file is too large to save.".into());
    }
    let name = export_file_name(&file_name).ok_or("That is not a usable file name.")?;
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let (tx, rx) = std::sync::mpsc::channel();
        let mut dialog = app
            .dialog()
            .file()
            .set_file_name(&name)
            .add_filter("JSON", &["json"]);
        if let Ok(dir) = app.path().download_dir() {
            dialog = dialog.set_directory(dir);
        }
        dialog.save_file(move |p| {
            let _ = tx.send(p);
        });
        let chosen = tauri::async_runtime::spawn_blocking(move || rx.recv())
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        let Some(chosen) = chosen else {
            return Ok(None);
        };
        let path = chosen.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, contents.as_bytes()).map_err(|e| e.to_string())?;
        Ok(Some(path.display().to_string()))
    }
    #[cfg(not(desktop))]
    {
        let dir = app
            .path()
            .download_dir()
            .or_else(|_| app.path().document_dir())
            .or_else(|_| app.path().app_data_dir())
            .map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        create_unique(&dir, &name, contents.as_bytes()).map(|p| Some(p.display().to_string()))
    }
}

#[tauri::command]
fn bluetooth_default() -> bool {
    bluetooth_default_for(
        std::env::var("STOMPSTATION_BLUETOOTH").ok().as_deref(),
        !cfg!(debug_assertions),
        cfg!(target_os = "android"),
    )
}

/// Find the pedals that are available right now, for the start screen.
#[tauri::command]
async fn scan(bluetooth: bool) -> Result<Vec<Discovered>, String> {
    blocking(move || Ok(scan_devices(bluetooth))).await
}

/// Sets the flag back to false when dropped.
struct ClearOnDrop<'a>(&'a AtomicBool);
impl Drop for ClearOnDrop<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Runs `f` unless another connect is in progress; the flag is cleared afterwards, even if `f` panics,
/// so later connects are not refused for good.
fn connect_guarded<T>(
    flag: &AtomicBool,
    f: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    if flag.swap(true, Ordering::SeqCst) {
        return Err("already connecting".to_string());
    }
    let _clear = ClearOnDrop(flag);
    f()
}

/// Connect to the pedal over USB (`usb`), Bluetooth LE (`ble`), Wi-Fi (`wifi`, optionally at
/// `address` as `host:port`, else discovered) or to the built-in simulator (`sim`).
#[tauri::command]
async fn connect(
    source: String,
    address: Option<String>,
    app: AppHandle,
) -> Result<Snapshot, String> {
    blocking(move || {
        // One connect at a time: two racing would fight over the single USB/BLE connection.
        connect_guarded(&app.state::<TunerPoll>().1, || {
            connect_blocking(&app, &source, address.as_deref())
        })
    })
    .await
}

fn refresh_in(session: Option<&mut Session>) -> Result<Vec<ValueChange>, String> {
    let s = session.ok_or("not connected")?;
    match s.client.refresh_changes(&mut s.tree, "root\\app") {
        Ok(c) => Ok(changes(c)),
        Err(e) => {
            s.broken = true;
            Err(err(e))
        }
    }
}

/// Re-read the live values under `root\app` and return only what changed.
#[tauri::command]
async fn refresh(app: AppHandle) -> Result<Vec<ValueChange>, String> {
    with_session(app, refresh_in).await
}

/// Re-read a handful of parameters (Live mode's four dials). Read-only, and limited to `root\\app`.
fn refresh_paths_in(
    session: Option<&mut Session>,
    paths: &[String],
) -> Result<Vec<ValueChange>, String> {
    let s = session.ok_or("not connected")?;
    if paths.len() > 8
        || paths
            .iter()
            .any(|p| !p.to_ascii_lowercase().starts_with("root\\app\\"))
    {
        return Err("only a few root\\app parameters can be re-read this way".into());
    }
    let mut out = Vec::new();
    for p in paths {
        match s.client.refresh_changes(&mut s.tree, p) {
            Ok(c) => out.extend(changes(c)),
            Err(e) => return Err(note_link(s, e)),
        }
    }
    Ok(out)
}

#[tauri::command]
async fn refresh_paths(paths: Vec<String>, app: AppHandle) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| refresh_paths_in(s, &paths)).await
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
    if let Err(e) = s
        .client
        .refresh_changes(&mut s.tree, "root\\settings\\tuner")
    {
        s.broken = true;
        return Err(err(e));
    }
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
struct TunerPoll(AtomicU64, AtomicBool);

/// Poll rate while the tuner view is open (~30 Hz, one request per tick).
const TUNER_TICK: Duration = Duration::from_millis(33);

/// Start the tuner poll on a background thread; samples arrive as `tuner` events.
#[tauri::command]
async fn start_tuner(app: AppHandle, poll: State<'_, TunerPoll>) -> Result<(), String> {
    let gen = poll.0.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        tuner_poll_loop(
            &app.state::<AppState>(),
            &app.state::<TunerPoll>(),
            gen,
            |ev| {
                let _ = match ev {
                    TunerEvent::Sample(s) => app.emit("tuner", s),
                    TunerEvent::Error(e) => app.emit("tuner-error", e),
                };
            },
        )
    });
    Ok(())
}

/// What the tuner poll reports to the UI.
enum TunerEvent {
    Sample(TunerSample),
    Error(String),
}

/// The tuner poll: one sample per tick until the generation changes or a read fails.
fn tuner_poll_loop(state: &AppState, poll: &TunerPoll, gen: u64, mut emit: impl FnMut(TunerEvent)) {
    let mut next = Instant::now();
    let mut last: Option<TunerSample> = None;
    loop {
        if poll.0.load(Ordering::SeqCst) != gen {
            return;
        }
        let sample = {
            let mut guard = match state.0.lock() {
                Ok(g) => g,
                Err(_) => {
                    emit(TunerEvent::Error(
                        "the device session is unavailable".to_string(),
                    ));
                    return;
                }
            };
            tuner_sample_in(guard.as_mut())
        };
        match sample {
            Ok(s) => {
                // An unchanged reading (silence, steady note) is not worth an IPC event.
                if last.as_ref() != Some(&s) {
                    emit(TunerEvent::Sample(s.clone()));
                    last = Some(s);
                }
            }
            Err(e) => {
                emit(TunerEvent::Error(e));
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
}

#[tauri::command]
async fn stop_tuner(poll: State<'_, TunerPoll>) -> Result<(), String> {
    poll.0.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

/// Never leave the pedal in tuner mode: write OFF if the tree says it is on. Best effort (the
/// connection may already be gone), and the only write this does is the tuner power.
fn tuner_off_in(session: Option<&mut Session>) {
    if let Some(s) = session.filter(|s| !s.broken) {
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

/// A timeout or I/O error means the link is probably dead: remember it so cleanup does not block on it.
fn note_link(s: &mut Session, e: stomp_core::Error) -> String {
    if matches!(e, stomp_core::Error::Timeout | stomp_core::Error::Io(_)) {
        s.broken = true;
    }
    err(e)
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
    hardware_write_allowed(&s.source, WriteKind::PresetSelect, "")?;
    Ok(changes(
        s.client
            .select_preset(&mut s.tree, name)
            .map_err(|e| note_link(s, e))?,
    ))
}

fn set_chain_in(session: Option<&mut Session>, value: &Value) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::Chain, "root\\app\\router")?;
    Ok(changes(
        s.client
            .set_chain(&mut s.tree, value)
            .map_err(|e| note_link(s, e))?,
    ))
}

/// Saving writes the preset slot: simulator-only until the protocol is confirmed.
fn save_preset_in(session: Option<&mut Session>) -> Result<(), String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetSave, "")?;
    s.client.save_preset(&s.tree).map_err(|e| note_link(s, e))
}

/// Preset reorder (`dmove`, the pedal echoes the request and the list is read back).
fn move_preset_in(
    session: Option<&mut Session>,
    from: usize,
    to: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetMove, "")?;
    s.client
        .move_preset(&mut s.tree, from, to)
        .map_err(|e| note_link(s, e))?;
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

/// Preset swap (two `dmove`s).
fn swap_presets_in(
    session: Option<&mut Session>,
    a: usize,
    b: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetMove, "")?;
    s.client
        .swap_presets(&mut s.tree, a, b)
        .map_err(|e| note_link(s, e))?;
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

/// Store the current sound as a new preset, in `slot` (an empty one) or the first empty slot. The write is
/// the plain save with a new name (`value` first), which the real pedal took on 2026-12-05 for the first
/// empty slot; any other slot needs the unconfirmed `dmove` swap, so that stays simulator-only.
fn store_preset_in(
    session: Option<&mut Session>,
    name: &str,
    slot: Option<usize>,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    let first_empty = s
        .tree
        .get("root\\presets")
        .and_then(|n| n.value.as_array())
        .and_then(|a| a.iter().position(|v| v.as_str() == Some("")));
    let kind = if slot.is_none() || slot == first_empty {
        WriteKind::PresetStore
    } else {
        WriteKind::PresetStoreAt
    };
    hardware_write_allowed(&s.source, kind, "")?;
    let (_, ch) = s
        .client
        .store_preset(&mut s.tree, name, slot)
        .map_err(|e| note_link(s, e))?;
    Ok(changes(ch))
}

/// A new BLANK preset: the working sound is cleared (as VoidX's Clear Chain does) and stored under `name`.
/// Simulator only until it has been tried on a pedal (`PresetNew`).
fn new_preset_in(
    session: Option<&mut Session>,
    name: &str,
    slot: Option<usize>,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetNew, "")?;
    let first_empty = s
        .tree
        .get("root\\presets")
        .and_then(|n| n.value.as_array())
        .and_then(|a| a.iter().position(|v| v.as_str() == Some("")));
    let kind = if slot.is_none() || slot == first_empty {
        WriteKind::PresetStore
    } else {
        WriteKind::PresetStoreAt
    };
    hardware_write_allowed(&s.source, kind, "")?;
    let (_, ch) = s
        .client
        .new_preset(&mut s.tree, name, slot)
        .map_err(|e| note_link(s, e))?;
    Ok(changes(ch))
}

/// Delete a stored preset (a blank-record `dwrite`, confirmed on the pedal 2026-12-05).
fn delete_preset_in(
    session: Option<&mut Session>,
    slot: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetDelete, "")?;
    Ok(changes(
        s.client
            .delete_preset(&mut s.tree, slot)
            .map_err(|e| note_link(s, e))?,
    ))
}

/// Put a library IR in an empty IR slot (`WriteKind::IrUpload`, confirmed on a pedal over USB 2026-12-06).
fn upload_ir_in(
    session: Option<&mut Session>,
    slot: usize,
    name: &str,
    wav: &[u8],
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::IrUpload, "")?;
    Ok(changes(
        s.client
            .upload_ir(&mut s.tree, slot, name, wav)
            .map_err(|e| note_link(s, e))?,
    ))
}

/// Live knob (F1-F4) assignment: where the pedal stores it is a guess, so simulator-only.
fn assign_knob_in(
    session: Option<&mut Session>,
    ctl: &str,
    target: &str,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::KnobAssign, ctl)?;
    Ok(changes(
        s.client
            .assign_knob(&mut s.tree, ctl, target)
            .map_err(|e| note_link(s, e))?,
    ))
}

/// Point a MIDI CC at a parameter through one of the pedal's controllers (source, CC address, link target and
/// range). The tree shows these nodes but no write to them was tried on the pedal, so simulator-only.
#[allow(clippy::too_many_arguments)]
fn assign_controller_in(
    session: Option<&mut Session>,
    ctl: &str,
    slot: u8,
    cc: u8,
    target: &str,
    min: f64,
    max: f64,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::ControllerAssign, ctl)?;
    let link = stomp_core::ControllerLink {
        slot,
        cc,
        target: target.to_string(),
        min,
        max,
    };
    Ok(changes(
        s.client
            .assign_controller(&mut s.tree, ctl, &link)
            .map_err(|e| note_link(s, e))?,
    ))
}

#[derive(Serialize)]
struct MidiResult {
    note: String,
    changes: Vec<ValueChange>,
}

/// MIDI test message ("pc" or "cc"; channel 1-16). Simulator only: a real pedal takes MIDI on its own
/// input, which this app cannot reach yet. It can change the sound, so it needs editing on.
fn send_midi_in(
    session: Option<&mut Session>,
    kind: &str,
    channel: u8,
    number: u8,
    value: u8,
) -> Result<MidiResult, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::MidiSend, "")?;
    let msg = match kind {
        "pc" => MidiMessage::ProgramChange {
            channel,
            program: number,
        },
        "cc" => MidiMessage::ControlChange {
            channel,
            controller: number,
            value,
        },
        _ => return Err("unknown MIDI message".into()),
    };
    let (note, ch) = s
        .client
        .send_midi(&mut s.tree, msg)
        .map_err(|e| note_link(s, e))?;
    Ok(MidiResult {
        note,
        changes: changes(ch),
    })
}

/// Model/IR pickers: the write format is assumed from the preset plist and unconfirmed, so
/// simulator-only until the user opts in.
fn select_model_in(
    session: Option<&mut Session>,
    path: &str,
    name: &str,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::Model, path)?;
    Ok(changes(
        s.client
            .select_model(&mut s.tree, path, name)
            .map_err(|e| note_link(s, e))?,
    ))
}

#[tauri::command]
async fn select_model(
    path: String,
    name: String,
    app: AppHandle,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| select_model_in(s, &path, &name)).await
}

#[tauri::command]
async fn set_editing(on: bool, app: AppHandle) -> Result<(), String> {
    with_session(app, move |s| set_editing_in(s, on)).await
}

fn set_editing_in(session: Option<&mut Session>, on: bool) -> Result<(), String> {
    if let Some(s) = session {
        s.editing = on;
    }
    Ok(())
}

#[tauri::command]
async fn select_preset(name: String, app: AppHandle) -> Result<Vec<ValueChange>, String> {
    // MIDI bridge values still waiting belonged to the sound being left: never write them onto the new preset.
    app.state::<bridge::BridgeState>().clear_pending();
    with_session(app, move |s| select_preset_in(s, &name)).await
}

#[tauri::command]
async fn set_chain(value: Value, app: AppHandle) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| set_chain_in(s, &value)).await
}

#[tauri::command]
async fn save_preset(app: AppHandle) -> Result<(), String> {
    with_session(app, save_preset_in).await
}

#[tauri::command]
async fn store_preset(
    name: String,
    slot: Option<usize>,
    blank: Option<bool>,
    app: AppHandle,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| {
        if blank.unwrap_or(false) {
            new_preset_in(s, &name, slot)
        } else {
            store_preset_in(s, &name, slot)
        }
    })
    .await
}

#[tauri::command]
async fn delete_preset(slot: usize, app: AppHandle) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| delete_preset_in(s, slot)).await
}

#[tauri::command]
async fn upload_ir(
    slot: usize,
    name: String,
    id: String,
    app: AppHandle,
) -> Result<Vec<ValueChange>, String> {
    let wav = tone3000::library_ir_bytes(&app, &id)?;
    with_session(app, move |s| upload_ir_in(s, slot, &name, &wav)).await
}

#[tauri::command]
async fn assign_knob(
    ctl: String,
    target: String,
    app: AppHandle,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| assign_knob_in(s, &ctl, &target)).await
}

#[tauri::command]
async fn assign_controller(
    ctl: String,
    slot: u8,
    cc: u8,
    target: String,
    min: f64,
    max: f64,
    app: AppHandle,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| {
        assign_controller_in(s, &ctl, slot, cc, &target, min, max)
    })
    .await
}

#[tauri::command]
async fn send_midi(
    kind: String,
    channel: u8,
    number: u8,
    value: u8,
    app: AppHandle,
) -> Result<MidiResult, String> {
    with_session(app, move |s| send_midi_in(s, &kind, channel, number, value)).await
}

#[tauri::command]
async fn swap_presets(a: usize, b: usize, app: AppHandle) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| swap_presets_in(s, a, b)).await
}

#[tauri::command]
async fn move_preset(from: usize, to: usize, app: AppHandle) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| move_preset_in(s, from, to)).await
}

/// Validate (stomp-core's `validate_write`), write, and return the value the device reports.
/// Rejected writes never reach the device.
/// The only tuner writes: power and reference pitch. They work on hardware and while the editing
/// lock is on (the tuner is a performance tool, like switching presets).
const TUNER_LEVEL: &str = "root\\settings\\tuner\\tuner\\lvl";

fn write_in(
    session: Option<&mut Session>,
    path: &str,
    value: &Value,
) -> Result<ValueChange, String> {
    let s = session.ok_or("not connected")?;
    hardware_write_allowed(&s.source, WriteKind::Value, path)?;
    if path != TUNER_ON && path != TUNER_REF {
        require_editing(s)?;
    }
    let reported = s
        .client
        .write_checked(&mut s.tree, path, value)
        .map_err(|e| note_link(s, e))?;
    Ok(ValueChange {
        path: path.to_string(),
        value: reported,
    })
}

/// Give the pedal a Wi-Fi network. Allowed on the pedal (the one `root\sys` exception, see
/// `hardware_write_allowed`); editing must be on. The name and password are validated, sent, and never stored or echoed.
fn join_wifi_in(
    session: Option<&mut Session>,
    ssid: &str,
    password: &str,
) -> Result<String, String> {
    let s = session.ok_or("not connected")?;
    hardware_write_allowed(&s.source, WriteKind::Value, stomp_core::client::WIFI_SSID)?;
    require_editing(s)?;
    s.client
        .join_wifi(ssid, password)
        .map_err(|e| note_link(s, e))?;
    s.client.wifi_state().map_err(|e| note_link(s, e))
}

#[tauri::command]
async fn join_wifi(ssid: String, password: String, app: AppHandle) -> Result<String, String> {
    with_session(app, move |s| join_wifi_in(s, &ssid, &password)).await
}

/// The pedal's Wi-Fi state text only (never the network name or password). Read-only.
#[tauri::command]
async fn wifi_state(app: AppHandle) -> Result<String, String> {
    with_session(app, wifi_state_in).await
}

fn wifi_state_in(session: Option<&mut Session>) -> Result<String, String> {
    let s = session.ok_or("not connected")?;
    s.client.wifi_state().map_err(|e| note_link(s, e))
}

/// Write one parameter. Only float/enum/simple item nodes outside `root\sys` and
/// `root\presets` are accepted; see `Tree::validate_write`.
#[tauri::command]
async fn write_value(path: String, value: Value, app: AppHandle) -> Result<ValueChange, String> {
    with_session(app, move |s| write_in(s, &path, &value)).await
}

#[tauri::command]
async fn disconnect(app: AppHandle) -> Result<(), String> {
    app.state::<TunerPoll>().0.fetch_add(1, Ordering::SeqCst);
    blocking(move || disconnect_in(&app.state::<AppState>())).await
}

fn disconnect_in(state: &AppState) -> Result<(), String> {
    let old = state.0.lock().map_err(err)?.take();
    close_session(old); // skips the tuner-off write when the link is known to be dead
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_dialog::init());
    builder
        .manage(AppState::default())
        .manage(TunerPoll::default())
        .manage(bridge::BridgeState::default())
        .manage(tone3000::Tone3000State::default())
        .on_page_load(|webview, payload| {
            // A (re)load throws away the page's tuner listeners: stop the poll thread they fed.
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                webview
                    .app_handle()
                    .state::<TunerPoll>()
                    .0
                    .fetch_add(1, Ordering::SeqCst);
            }
        })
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
            scan,
            bluetooth_default,
            save_export,
            refresh,
            refresh_paths,
            start_tuner,
            stop_tuner,
            write_value,
            join_wifi,
            wifi_state,
            set_editing,
            select_preset,
            select_model,
            set_chain,
            save_preset,
            move_preset,
            swap_presets,
            store_preset,
            delete_preset,
            upload_ir,
            assign_knob,
            assign_controller,
            bridge::bridge_ports,
            bridge::bridge_start,
            bridge::bridge_set_rules,
            bridge::bridge_stop,
            tone3000::tone3000_status,
            tone3000::tone3000_sign_in,
            tone3000::tone3000_cancel_sign_in,
            tone3000::tone3000_sign_out,
            tone3000::tone3000_tones,
            tone3000::tone3000_tone,
            tone3000::tone3000_download,
            tone3000::tone3000_library,
            tone3000::tone3000_library_delete,
            tone3000::tone3000_open_library,
            tone3000::tone3000_open_url,
            send_midi,
            disconnect
        ])
        .run(tauri::generate_context!())
        .expect("error while running StompStation Control");
}

#[cfg(test)]
mod tests {
    #[test]
    fn export_names_are_safe_and_never_overwrite() {
        assert_eq!(
            export_file_name("Brit Lead - HP42.stomppreset.json").unwrap(),
            "Brit Lead - HP42.stomppreset.json"
        );
        assert_eq!(
            export_file_name("../../etc/passwd").unwrap(),
            "_.._etc_passwd"
        );
        assert_eq!(export_file_name("..hidden").unwrap(), "hidden");
        assert_eq!(export_file_name("a\u{0}b").unwrap(), "a_b");
        assert!(export_file_name("   ").is_none());
        assert!(export_file_name("...").is_none());
        assert_eq!(export_file_name(&"x".repeat(500)).unwrap().len(), 120);

        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let a = create_unique(dir, "p.json", b"one").unwrap();
        let b = create_unique(dir, "p.json", b"two").unwrap();
        assert_ne!(a, b);
        assert_eq!(b.file_name().unwrap().to_str().unwrap(), "p (2).json");
        assert_eq!(std::fs::read(&a).unwrap(), b"one");
    }

    #[test]
    fn bluetooth_is_scanned_on_open_only_in_release_builds() {
        assert!(bluetooth_default_for(None, true, false));
        assert!(!bluetooth_default_for(None, false, false)); // debug
        assert!(!bluetooth_default_for(None, true, true)); // android
        assert!(!bluetooth_default_for(Some("0"), true, false));
        assert!(bluetooth_default_for(Some("1"), false, false));
        assert!(bluetooth_default_for(Some("other"), true, false));
    }

    use super::*;
    use serde_json::json;
    use std::sync::Arc;

    fn session() -> Session {
        let mut client: Client<Boxed> =
            Client::new(Box::new(SimDevice::from_browse(SIM_TREE).unwrap()));
        let tree = client.browse("root").unwrap();
        Session {
            client,
            tree,
            source: "sim".into(),
            editing: true,
            broken: false,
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
        assert!(store_preset_in(Some(&mut s), "X", None).is_err());
        assert!(delete_preset_in(Some(&mut s), 0).is_err());
        assert!(upload_ir_in(Some(&mut s), 40, "Locked", &click_wav()).is_err());
        assert!(assign_knob_in(Some(&mut s), "root\\app\\output\\pst\\ctl1", "").is_err());
        assert!(send_midi_in(Some(&mut s), "pc", 1, 1, 0).is_err());
        // controller assignment is allowed on a pedal (confirmed over USB 2026-12-06) but still validated
        let ctl = "root\\app\\output\\pst\\ctl1";
        assert!(
            assign_controller_in(Some(&mut s), ctl, 1, 40, "root\\sys\\key", 0.0, 100.0).is_err()
        );
        assert!(assign_controller_in(
            Some(&mut s),
            "root\\settings\\misc\\ctl4",
            1,
            40,
            "root\\app\\reverb\\mix",
            0.0,
            100.0
        )
        .is_err()); // never set up
        assert!(swap_presets_in(Some(&mut s), 0, 1).is_err());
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
        let ch = store_preset_in(Some(&mut s), "Mine", None).unwrap();
        assert!(ch.iter().any(|c| c.path == "root\\presets"));
        assert!(store_preset_in(Some(&mut s), "Mine", None).is_err());
        assert!(store_preset_in(Some(&mut s), "Other", Some(0)).is_err());
        assert!(store_preset_in(Some(&mut s), "Far", Some(50)).is_ok());
        let ch = delete_preset_in(Some(&mut s), 50).unwrap();
        assert!(ch.iter().any(|c| c.path == "root\\presets"));
        assert!(delete_preset_in(Some(&mut s), 50).is_err());
        assert!(swap_presets_in(Some(&mut s), 0, 1).is_ok());
        assert!(swap_presets_in(Some(&mut s), 0, 9999).is_err());
        let r = send_midi_in(Some(&mut s), "pc", 1, 1, 0).unwrap();
        assert!(r.note.starts_with("switched"));
        assert!(send_midi_in(Some(&mut s), "cc", 1, 9, 127).is_ok());
        let ctl = "root\\app\\output\\pst\\ctl1";
        let ch = assign_controller_in(
            Some(&mut s),
            ctl,
            1,
            40,
            "root\\app\\reverb\\mix",
            0.0,
            100.0,
        )
        .unwrap();
        assert!(ch.iter().any(|c| c.path.ends_with("ctl1\\lnk1\\lnk")));
        assert!(
            assign_controller_in(Some(&mut s), ctl, 1, 40, "root\\sys\\key", 0.0, 100.0).is_err()
        );
        assert!(send_midi_in(Some(&mut s), "xx", 1, 9, 127).is_err());
        assert!(send_midi_in(Some(&mut s), "cc", 0, 9, 127).is_err());
        let ctl = "root\\app\\output\\pst\\ctl1";
        assert!(assign_knob_in(Some(&mut s), ctl, "root\\app\\gate\\threshold").is_ok());
        assert!(assign_knob_in(Some(&mut s), ctl, "root\\sys\\key").is_err());
    }

    #[test]
    fn a_new_preset_starts_blank_and_works_on_a_pedal_but_not_while_locked() {
        for src in ["sim", "usb", "ble", "wifi"] {
            let mut s = session();
            s.source = src.into();
            let ch = new_preset_in(Some(&mut s), "Blank One", Some(40)).unwrap();
            assert!(ch.iter().any(|c| c.path == "root\\presets"));
            let chain = stomp_core::chain::Chain::from_tree(&s.tree).unwrap();
            assert!(chain
                .slots
                .iter()
                .zip(&chain.fixed)
                .all(|(slot, fixed)| *fixed || slot.is_empty()));
            assert_eq!(
                s.tree.get("root\\app\\preset").unwrap().value,
                json!("Blank One")
            );
            // a taken name or a slot that is not empty is refused before anything is blanked
            assert!(new_preset_in(Some(&mut s), "Blank One", None).is_err());
            assert!(new_preset_in(Some(&mut s), "Other", Some(0)).is_err());
            s.editing = false;
            assert!(new_preset_in(Some(&mut s), "Locked", None).is_err());
        }
    }

    /// A 48 kHz mono 32-bit float WAV of a decaying click, 3000 samples.
    fn click_wav() -> Vec<u8> {
        let data: Vec<u8> = (0..3000)
            .flat_map(|i| (0.5 * (-(i as f32) / 300.0).exp()).to_le_bytes())
            .collect();
        let mut b = b"RIFF".to_vec();
        b.extend((36 + data.len() as u32).to_le_bytes());
        b.extend(b"WAVEfmt ");
        for v in [
            16u32.to_le_bytes().to_vec(),
            3u16.to_le_bytes().to_vec(),
            1u16.to_le_bytes().to_vec(),
            48_000u32.to_le_bytes().to_vec(),
            192_000u32.to_le_bytes().to_vec(),
            4u16.to_le_bytes().to_vec(),
            32u16.to_le_bytes().to_vec(),
        ] {
            b.extend(v);
        }
        b.extend(b"data");
        b.extend((data.len() as u32).to_le_bytes());
        b.extend(data);
        b
    }

    #[test]
    fn an_ir_can_be_uploaded_in_the_simulator_and_is_listed() {
        let mut s = session();
        let list = s.tree.get("root\\ir_list").unwrap().value.clone();
        let free = list
            .as_array()
            .unwrap()
            .iter()
            .position(|n| n == "")
            .unwrap();
        let ch = upload_ir_in(Some(&mut s), free, "Uploaded IR", &click_wav()).unwrap();
        assert!(ch.iter().any(|c| c.path == "root\\ir_list"));
        assert_eq!(
            s.tree.get("root\\ir_list").unwrap().value[free],
            "Uploaded IR"
        );
        // the slot is now taken, and an unusable file is refused with the reason
        assert!(upload_ir_in(Some(&mut s), free, "Again", &click_wav())
            .unwrap_err()
            .contains("already holds"));
        let e = upload_ir_in(Some(&mut s), free + 1, "Bad", b"nope").unwrap_err();
        assert!(e.contains("not a WAV"), "{e}");
        assert!(upload_ir_in(None, 0, "X", &[]).is_err());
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
    fn reordering_presets_is_allowed_on_hardware_including_into_an_empty_slot() {
        let mut s = session();
        s.source = "usb".into();
        assert!(move_preset_in(Some(&mut s), 0, 1).is_ok());
        assert!(swap_presets_in(Some(&mut s), 0, 1).is_ok());
        let empty = stomp_core::client::preset_names(&s.tree)
            .iter()
            .position(String::is_empty)
            .unwrap();
        assert!(move_preset_in(Some(&mut s), 0, empty).is_ok());
        assert!(swap_presets_in(Some(&mut s), empty, 0).is_ok());
        // preset select stays available
        assert!(select_preset_in(Some(&mut s), "Arena Rock Stereo - CR").is_ok());
    }

    #[test]
    fn save_as_into_any_empty_slot_is_allowed_on_a_pedal() {
        for src in ["usb", "ble", "wifi"] {
            let mut s = session();
            s.source = src.into();
            let first = s
                .tree
                .get("root\\presets")
                .and_then(|n| n.value.as_array())
                .and_then(|a| a.iter().position(|v| v.as_str() == Some("")))
                .unwrap();
            // naming the first empty slot is the same as not naming one
            assert!(store_preset_in(Some(&mut s), "Mine", Some(first)).is_ok());
            assert!(store_preset_in(Some(&mut s), "Mine Too", None).is_ok());
            // a later empty slot works too (save as, then a swap; confirmed 2026-12-05)
            assert!(store_preset_in(Some(&mut s), "Far", Some(first + 5)).is_ok());
        }
    }

    #[test]
    fn every_unproven_write_kind_is_refused_on_usb_and_ble_and_nothing_reaches_the_device() {
        for src in ["usb", "ble", "wifi"] {
            let mut s = session();
            s.source = src.into();
            let before = s.tree.get("root\\app\\router").unwrap().value.clone();
            // model select
            assert!(
                select_model_in(Some(&mut s), "root\\app\\amp\\model", "CR - Cali")
                    .unwrap_err()
                    .contains("simulator")
            );
            // uploading an IR, with the file and slot fine
            let ir_before = s.tree.get("root\\ir_list").unwrap().value.clone();
            let free = ir_before
                .as_array()
                .unwrap()
                .iter()
                .position(|n| n == "")
                .unwrap();
            // (IR upload was confirmed on a pedal over USB 2026-12-06, so it is allowed here; models are not built)
            assert!(upload_ir_in(Some(&mut s), free, "Allowed", &click_wav()).is_ok());
            assert_eq!(s.tree.get("root\\ir_list").unwrap().value[free], "Allowed");
            // sys and settings values (other than the tuner)
            for p in [
                "root\\sys\\key",
                "root\\sys\\wifi\\password",
                "root\\settings\\misc\\x",
                "root\\settings\\tuner\\tuner\\lvl",
            ] {
                assert!(write_in(Some(&mut s), p, &json!("x")).is_err(), "{p}");
            }
            assert_eq!(s.tree.get("root\\app\\router").unwrap().value, before);
            // the verified writes still work
            assert!(write_in(Some(&mut s), "root\\app\\gate\\on_off", &json!("ON")).is_ok());
            assert!(write_in(Some(&mut s), "root\\app\\output\\vol", &json!(40.0)).is_ok());
            assert!(write_in(Some(&mut s), TUNER_ON, &json!("ON")).is_ok());
        }
    }

    #[test]
    fn refresh_paths_reads_only_a_few_app_parameters() {
        let mut s = session();
        let ok = refresh_paths_in(
            Some(&mut s),
            &[
                "root\\app\\amp\\low".to_string(),
                "root\\app\\amp\\gain".to_string(),
            ],
        );
        assert!(ok.is_ok());
        for bad in ["root\\sys\\key", "root\\settings\\misc", "root"] {
            assert!(
                refresh_paths_in(Some(&mut s), &[bad.to_string()]).is_err(),
                "{bad}"
            );
        }
        assert!(
            refresh_paths_in(Some(&mut s), &vec!["root\\app\\amp\\low".to_string(); 9]).is_err()
        );
        assert!(refresh_paths_in(None, &[]).is_err());
    }

    #[test]
    fn joining_wifi_is_allowed_everywhere_but_other_system_writes_still_are_not() {
        for src in ["sim", "usb", "ble", "wifi"] {
            let mut s = session();
            s.source = src.into();
            assert_eq!(
                join_wifi_in(Some(&mut s), "Home", "correct horse").unwrap(),
                "CONNECTED",
                "{src}"
            );
            assert!(join_wifi_in(Some(&mut s), "Home", "short").is_err());
            s.editing = false;
            assert_eq!(
                join_wifi_in(Some(&mut s), "Home", "correct horse").unwrap_err(),
                "editing is not enabled"
            );
            // the generic write path still cannot touch the system nodes
            s.editing = true;
            for p in [
                "root\\sys\\wifi\\ssid",
                "root\\sys\\wifi\\state",
                "root\\sys\\key",
            ] {
                assert!(
                    write_in(Some(&mut s), p, &Value::from("x")).is_err(),
                    "{src} {p}"
                );
            }
        }
        assert_eq!(join_wifi_in(None, "a", "b").unwrap_err(), "not connected");
    }

    #[test]
    fn secrets_never_reach_the_snapshot() {
        let mut fixture = SIM_TREE.to_string();
        fixture.push_str("\r\nroot\\sys\\wifi\\password:{\"desc\":\"Password\",\"value\":\"hunter2-wifi\",\"type\":\"item\",\"item_type\":\"string\",\"def\":\"\"}");
        let tree = Tree::from_browse(&fixture).unwrap();
        let json = serde_json::to_string(&snapshot_nodes(&tree)).unwrap();
        assert!(!json.contains("hunter2-wifi"));
        assert!(!json.contains("0000000000000000000000000000"));
        assert!(!json.contains("sspro")); // licence
        let id = snapshot_nodes(&tree)
            .into_iter()
            .find(|n| n.path == "root\\sys\\_id")
            .unwrap();
        assert_eq!(id.meta["value"], json!("•••• 0000"));
        let ver = snapshot_nodes(&tree)
            .into_iter()
            .find(|n| n.path == "root\\sys\\_ver")
            .unwrap();
        assert_eq!(ver.meta["value"], json!("2.2.4"));
        assert_eq!(
            mask_tail("héllo wörld"),
            "•••• wörld".replace("wörld", "örld")
        );
    }

    #[test]
    fn a_broken_link_is_not_written_to_on_cleanup() {
        let mut s = session();
        write_in(Some(&mut s), TUNER_ON, &json!("ON")).unwrap();
        s.broken = true;
        tuner_off_in(Some(&mut s));
        assert_eq!(s.tree.get(TUNER_ON).unwrap().value, json!("ON"));
    }

    /// Fails every request like a pulled cable.
    struct Dead(stomp_core::Error);
    impl Transport for Dead {
        fn request(&mut self, _lines: &[String]) -> stomp_core::Result<String> {
            Err(match self.0 {
                stomp_core::Error::Timeout => stomp_core::Error::Timeout,
                _ => stomp_core::Error::Protocol("boom".into()),
            })
        }
    }

    fn dead_session(e: stomp_core::Error) -> Session {
        let mut s = session();
        s.client = Client::new(Box::new(Dead(e)));
        s
    }

    #[test]
    fn sessions_open_for_the_simulator_and_refuse_unknown_sources() {
        let (s, snap) = open_session("sim", None).unwrap();
        assert!(s.editing && !s.broken);
        assert_eq!(
            (snap.source.as_str(), snap.name.as_str()),
            ("sim", "StompStation PRO")
        );
        assert!(!snap.version.is_empty() && snap.nodes.len() > 100);
        assert_eq!(
            open_session("bogus", None).err().unwrap(),
            "unknown source: bogus"
        );
    }

    #[test]
    fn wifi_sessions_use_the_typed_address() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            use std::io::{Read, Write};
            let (mut st, _) = listener.accept().unwrap();
            let mut dev = SimDevice::from_browse(SIM_TREE).unwrap();
            let (mut pending, mut buf) = (Vec::new(), [0u8; 4096]);
            loop {
                let Ok(k) = st.read(&mut buf) else { return };
                if k == 0 {
                    return;
                }
                pending.extend_from_slice(&buf[..k]);
                while let Some(i) = pending.iter().position(|&b| b == 0) {
                    let req: Vec<u8> = pending.drain(..=i).collect();
                    let mut out = dev
                        .handle_frame(&String::from_utf8_lossy(&req[..i]))
                        .into_bytes();
                    out.push(0);
                    if st.write_all(&out).is_err() {
                        return;
                    }
                }
            }
        });
        // surrounding whitespace is ignored
        let (s, snap) = open_session("wifi", Some(&format!("  {addr} "))).unwrap();
        assert_eq!(s.source, "wifi");
        assert_eq!(snap.name, "StompStation PRO");
        // a bad address is reported, not panicked on
        assert!(open_session("wifi", Some("127.0.0.1")).is_err());
    }

    #[test]
    fn the_first_pedal_found_is_used() {
        assert!(first_pedal(vec![]).unwrap_err().contains("No pedal found"));
        let f = |a: &str| stomp_core::net::Found {
            name: "voidx".into(),
            address: a.into(),
        };
        assert_eq!(
            first_pedal(vec![f("1.1.1.1:1"), f("2.2.2.2:2")]).unwrap(),
            "1.1.1.1:1"
        );
        assert_eq!(
            wifi_address(Some(" 10.0.0.1:5555 ")).unwrap(),
            "10.0.0.1:5555"
        );
    }

    #[test]
    fn refresh_needs_a_session_and_marks_a_dead_link() {
        assert_eq!(refresh_in(None).unwrap_err(), "not connected");
        assert!(refresh_in(Some(&mut session())).is_ok());
        let mut s = dead_session(stomp_core::Error::Timeout);
        assert!(refresh_in(Some(&mut s)).is_err());
        assert!(s.broken);
        // a broken link is not written to on cleanup, and the tuner poll reports it
        let mut s = dead_session(stomp_core::Error::Timeout);
        assert!(tuner_sample_in(Some(&mut s)).is_err());
        assert!(s.broken);
        assert_eq!(tuner_sample_in(None).unwrap_err(), "not connected");
    }

    #[test]
    fn only_timeouts_and_io_errors_mark_the_link_broken() {
        let mut s = session();
        assert!(note_link(&mut s, stomp_core::Error::Protocol("x".into())).contains("x"));
        assert!(!s.broken);
        note_link(&mut s, stomp_core::Error::Timeout);
        assert!(s.broken);
        let mut s = session();
        note_link(&mut s, std::io::Error::other("gone").into());
        assert!(s.broken);
        // the commands that go through note_link report a failing device
        let mut s = dead_session(stomp_core::Error::Timeout);
        assert!(refresh_paths_in(Some(&mut s), &["root\\app\\gate".to_string()]).is_err());
        assert!(s.broken);
        let mut s = dead_session(stomp_core::Error::Protocol("x".into()));
        assert!(select_preset_in(Some(&mut s), "Arena Rock Stereo - CR").is_err());
        let chain = s.tree.get("root\\app\\router").unwrap().value.clone();
        assert!(set_chain_in(Some(&mut s), &chain).is_err());
        assert!(save_preset_in(Some(&mut s)).is_err());
        assert!(move_preset_in(Some(&mut s), 0, 1).is_err());
        assert!(select_model_in(Some(&mut s), "root\\app\\amp\\model", "CR - Cali").is_err());
        assert!(write_in(Some(&mut s), "root\\app\\gate\\on_off", &json!("ON")).is_err());
    }

    #[test]
    fn editing_lock_and_session_helpers() {
        assert!(editable(None).is_err());
        let mut s = session();
        assert!(editable(Some(&mut s)).is_ok());
        s.editing = false;
        assert_eq!(
            editable(Some(&mut s)).err().unwrap(),
            "editing is not enabled"
        );
        assert_eq!(mask_tail(""), "");
        assert_eq!(mask_tail("ab"), "•••• ab");
        assert!(is_secret("ROOT\\SYS\\Wifi\\ssid"));
        assert!(!is_secret("root\\sys\\_name"));
        close_session(None);
        close_session(Some(session()));
        assert_eq!(err("x"), "x");
    }

    fn state_with_session() -> AppState {
        AppState(Mutex::new(Some(session())))
    }

    #[test]
    fn connect_disconnect_and_editing_work_on_the_shared_state() {
        let (state, poll) = (AppState::default(), TunerPoll::default());
        let snap = connect_in(&state, &poll, "sim", None).unwrap();
        assert_eq!(snap.source, "sim");
        assert!(!snap.nodes.is_empty());
        assert_eq!(poll.0.load(Ordering::SeqCst), 1);
        // connecting again replaces the session
        connect_in(&state, &poll, "sim", None).unwrap();
        assert_eq!(poll.0.load(Ordering::SeqCst), 2);
        with_state(&state, |s| set_editing_in(s, false)).unwrap();
        assert!(!state.0.lock().unwrap().as_ref().unwrap().editing);
        assert!(with_state(&state, wifi_state_in).is_ok());
        disconnect_in(&state).unwrap();
        assert!(state.0.lock().unwrap().is_none());
        assert_eq!(
            with_state(&state, wifi_state_in).unwrap_err(),
            "not connected"
        );
        assert!(with_state(&state, |s| set_editing_in(s, true)).is_ok());
        assert!(connect_in(&state, &poll, "nonsense", None).is_err());
    }

    #[test]
    fn a_poisoned_session_lock_is_reported_not_propagated() {
        let state = Arc::new(AppState::default());
        let s2 = state.clone();
        let _ = std::thread::spawn(move || {
            let _g = s2.0.lock().unwrap();
            panic!("poison");
        })
        .join();
        assert!(with_state(&state, |_| Ok(())).is_err());
        assert!(disconnect_in(&state).is_err());
        assert!(connect_in(&state, &TunerPoll::default(), "sim", None).is_err());
        let mut events = Vec::new();
        tuner_poll_loop(&state, &TunerPoll::default(), 0, |e| events.push(e));
        assert!(matches!(events.as_slice(), [TunerEvent::Error(m)] if m.contains("unavailable")));
    }

    #[test]
    fn only_one_connect_runs_at_a_time_and_the_flag_is_always_cleared() {
        let flag = AtomicBool::new(false);
        let r = connect_guarded(&flag, || {
            assert_eq!(
                connect_guarded(&flag, || Ok(())).unwrap_err(),
                "already connecting"
            );
            Ok(5)
        });
        assert_eq!(r.unwrap(), 5);
        assert!(!flag.load(Ordering::SeqCst));
        assert!(connect_guarded(&flag, || Err::<(), _>("x".into())).is_err());
        assert!(!flag.load(Ordering::SeqCst));
        let panicked = std::panic::catch_unwind(|| {
            let f = AtomicBool::new(false);
            let _ = connect_guarded(&f, || -> Result<(), String> { panic!("boom") });
        });
        assert!(panicked.is_err());
    }

    #[test]
    fn the_tuner_poll_sends_a_changed_reading_once_and_stops_on_a_new_generation() {
        let state = Arc::new(state_with_session());
        let poll = Arc::new(TunerPoll::default());
        let gen = poll.0.fetch_add(1, Ordering::SeqCst) + 1;
        let p2 = poll.clone();
        let stopper = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            p2.0.fetch_add(1, Ordering::SeqCst);
        });
        let mut samples = 0;
        tuner_poll_loop(&state, &poll, gen, |e| {
            if matches!(e, TunerEvent::Sample(_)) {
                samples += 1;
            }
        });
        stopper.join().unwrap();
        // the simulator reports the same reading every tick, so only the first is sent
        assert_eq!(samples, 1);
    }

    #[test]
    fn the_tuner_poll_reports_a_failed_read_and_ends() {
        let state = AppState::default(); // not connected
        let poll = TunerPoll::default();
        let mut events = Vec::new();
        tuner_poll_loop(&state, &poll, 0, |e| events.push(e));
        assert!(matches!(events.as_slice(), [TunerEvent::Error(m)] if m == "not connected"));
    }

    #[test]
    fn scanning_without_bluetooth_lists_usb_and_wifi_only() {
        let found = scan_devices(false);
        assert!(found
            .iter()
            .all(|d| d.source == "usb" || d.source == "wifi"));
        // the default follows the build type and platform (an unset override)
        let _ = bluetooth_default();
    }
}
