//! The device session: the open transport and tree, how a connection is made and ended, reading values back, and the
//! helpers every command uses.

use super::*;

pub(crate) const SIM_TREE: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

pub(crate) type Boxed = Box<dyn Transport + Send>;

pub(crate) struct Session {
    pub(crate) client: Client<Boxed>,
    pub(crate) tree: Tree,
    /// "usb", "ble", "wifi" or "sim". Unconfirmed protocol features are sim-only.
    pub(crate) source: String,
    /// Mirrors the UI's "Enable editing" lock; every write command refuses while it is off.
    pub(crate) editing: bool,
    /// Set when a read failed: the link is probably dead, so cleanup must not try to write to it
    /// (that would block until the transport times out).
    pub(crate) broken: bool,
}

/// The open session, and a generation that changes on every connect start, publish and disconnect.
/// A command remembers the generation it was submitted under and is refused if it has changed by the
/// time it gets the device lock, so it can never run on a different connection. Both are shared so a
/// disconnect can finish its cleanup on another thread when a request is holding the lock.
#[derive(Default)]
pub(crate) struct AppState(
    pub(crate) std::sync::Arc<Mutex<Option<Session>>>,
    pub(crate) std::sync::Arc<AtomicU64>,
);

impl From<Mutex<Option<Session>>> for AppState {
    fn from(slot: Mutex<Option<Session>>) -> Self {
        Self(std::sync::Arc::new(slot), std::sync::Arc::default())
    }
}

#[derive(Serialize, Debug)]
pub(crate) struct NodeDto {
    pub(crate) path: String,
    pub(crate) meta: Value,
}

#[derive(Serialize)]
pub(crate) struct Snapshot {
    pub(crate) source: String,
    pub(crate) name: String,
    pub(crate) version: String,
    pub(crate) nodes: Vec<NodeDto>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub(crate) struct ValueChange {
    pub(crate) path: String,
    pub(crate) value: Value,
}

pub(crate) fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Run blocking device work off the async runtime (serial/BLE calls can take seconds).
pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

/// Run `f` on a blocking thread with the session (if any) locked.
pub(crate) async fn with_session<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    f: impl FnOnce(Option<&mut Session>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    // The ticket is taken here, before the command waits for a thread and then for the device lock.
    let ticket = app.state::<AppState>().1.load(Ordering::SeqCst);
    blocking(move || with_ticket(&app.state::<AppState>(), ticket, f)).await
}

#[cfg(test)]
pub(crate) fn with_state<T>(
    state: &AppState,
    f: impl FnOnce(Option<&mut Session>) -> Result<T, String>,
) -> Result<T, String> {
    with_ticket(state, state.1.load(Ordering::SeqCst), f)
}

/// Run `f` on the session, unless the connection changed since `ticket` was taken.
pub(crate) fn with_ticket<T>(
    state: &AppState,
    ticket: u64,
    f: impl FnOnce(Option<&mut Session>) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state.0.lock().map_err(err)?;
    if state.1.load(Ordering::SeqCst) != ticket {
        return Err("the connection changed; try again".to_string());
    }
    f(guard.as_mut())
}

/// Switch the pedal's tuner off (if on) and drop the session, releasing the connection.
pub(crate) fn close_session(mut old: Option<Session>) {
    tuner_off_in(old.as_mut());
}

/// How long to look for the pedal on the network before suggesting a manual address.
pub(crate) const DISCOVERY_WAIT: Duration = Duration::from_secs(5);

/// The address to use for Wi-Fi: the one the user typed, else the first pedal that announces itself.
pub(crate) fn wifi_address(address: Option<&str>) -> Result<String, String> {
    if let Some(a) = address.map(str::trim).filter(|a| !a.is_empty()) {
        return Ok(a.to_string());
    }
    // coverage: `discover` needs a pedal announcing itself over mDNS; `first_pedal` is tested.
    first_pedal(stomp_core::net::discover(DISCOVERY_WAIT).map_err(err)?)
}

pub(crate) fn first_pedal(found: Vec<stomp_core::net::Found>) -> Result<String, String> {
    found.into_iter().next().map(|f| f.address).ok_or_else(|| {
        "No pedal found on this network. Check that it is on the same Wi-Fi, or enter its address (like 192.168.1.20:5555)."
            .to_string()
    })
}

// The `#[tauri::command]` wrappers are generic over the runtime and tested on Tauri's mock runtime
// (`command_tests.rs`); only `run`, `start_tuner`'s real window events and the OS dialogs need a live app.
pub(crate) fn connect_blocking<R: Runtime>(
    app: &AppHandle<R>,
    source: &str,
    address: Option<&str>,
) -> Result<Snapshot, String> {
    // Tell the screen which step the connect is on, and that bytes are arriving (`connect-progress` events).
    // Byte counts are throttled: a Bluetooth reply is hundreds of notifications.
    let events = app.clone();
    let last_bytes = Mutex::new(Instant::now() - Duration::from_secs(1));
    stomp_core::progress::set_sink(Some(std::sync::Arc::new(move |p| match p {
        stomp_core::progress::Progress::Stage(s) => {
            let _ = events.emit("connect-progress", serde_json::json!({ "stage": s }));
        }
        stomp_core::progress::Progress::Bytes(n) => {
            if let Ok(mut t) = last_bytes.lock() {
                if t.elapsed() >= Duration::from_millis(150) {
                    *t = Instant::now();
                    let _ = events.emit("connect-progress", serde_json::json!({ "bytes": n }));
                }
            }
        }
    })));
    let result = connect_in(
        &app.state::<AppState>(),
        &app.state::<TunerPoll>(),
        source,
        address,
    );
    stomp_core::progress::set_sink(None);
    result
}

pub(crate) fn connect_in(
    state: &AppState,
    poll: &TunerPoll,
    source: &str,
    address: Option<&str>,
) -> Result<Snapshot, String> {
    connect_with(state, poll, || open_session(source, address))
}

/// Injection seam for lifecycle tests; production uses [`open_session`].
pub(crate) fn connect_with(
    state: &AppState,
    poll: &TunerPoll,
    open: impl FnOnce() -> Result<(Session, Snapshot), String>,
) -> Result<Snapshot, String> {
    // Release any previous session first: the pedal (BLE) accepts only one connection.
    poll.0.fetch_add(1, Ordering::SeqCst);
    let mine = state.1.fetch_add(1, Ordering::SeqCst) + 1;
    let old = state.0.lock().map_err(err)?.take();
    close_session(old);

    let (session, snapshot) = open().inspect_err(|e| {
        stomp_core::diag::log("conn", format!("connect failed: {e}"));
    })?;
    let mut slot = state.0.lock().map_err(err)?;
    // A disconnect (or another connect) during the open changed the generation: the user no longer wants
    // this connection. Drop it without any cleanup writes.
    if state
        .1
        .compare_exchange(mine, mine + 1, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("the connection was cancelled".to_string());
    }
    *slot = Some(session);
    Ok(snapshot)
}

/// Open the transport for `source` (`usb`, `ble`, `wifi` or `sim`); nothing is sent yet.
pub(crate) fn open_transport(source: &str, address: Option<&str>) -> Result<Boxed, String> {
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
    Ok(transport)
}

/// Open the transport for `source`, read the device info and tree, and build the session plus the
/// snapshot the UI gets.
pub(crate) fn open_session(
    source: &str,
    address: Option<&str>,
) -> Result<(Session, Snapshot), String> {
    use stomp_core::diag;
    diag::log(
        "conn",
        format!(
            "connect over {source}{}",
            if address.is_some_and(|a| !a.trim().is_empty()) {
                " (address given)"
            } else {
                ""
            }
        ),
    );
    let opened = std::time::Instant::now();
    let transport = open_transport(source, address)?;
    diag::log(
        "conn",
        format!("transport open after {} ms", opened.elapsed().as_millis()),
    );
    let label = match source {
        "usb" => "usb",
        "ble" => "ble",
        "wifi" => "wifi",
        _ => "sim",
    };
    let mut client = Client::new(Box::new(diag::Logged::new(transport, label)) as Boxed);
    stomp_core::progress::stage("Reading the pedal's name and firmware");
    let info = client.info().map_err(|e| {
        diag::log("conn", format!("reading device info failed: {e}"));
        err(e)
    })?;
    stomp_core::progress::stage("Receiving the pedal's settings");
    let tree = client.browse("root").map_err(|e| {
        diag::log("conn", format!("reading the tree failed: {e}"));
        err(e)
    })?;
    diag::log(
        "conn",
        format!(
            "connected: firmware {}, {} nodes, {} skipped, {} ms in all",
            info.version,
            tree.iter().count(),
            tree.skipped().len(),
            opened.elapsed().as_millis()
        ),
    );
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
pub(crate) fn mask_tail(s: &str) -> String {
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
pub(crate) fn is_secret(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    p == "root\\sys\\key"
        || p == "root\\sys\\pwd"
        || p == "root\\sys\\_license"
        || p == "root\\sys\\wifi"
        || p.starts_with("root\\sys\\wifi\\")
}

/// The node list for the UI, with secrets stripped and the id masked. Names, version, arch and
/// author are kept.
pub(crate) fn snapshot_nodes(tree: &Tree) -> Vec<NodeDto> {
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

/// Sets the flag back to false when dropped.
pub(crate) struct ClearOnDrop<'a>(pub(crate) &'a AtomicBool);

impl Drop for ClearOnDrop<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Runs `f` unless another connect is in progress; the flag is cleared afterwards, even if `f` panics,
/// so later connects are not refused for good.
pub(crate) fn connect_guarded<T>(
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
pub async fn connect<R: Runtime>(
    source: String,
    address: Option<String>,
    app: AppHandle<R>,
) -> Result<Snapshot, String> {
    blocking(move || {
        // One connect at a time: two racing would fight over the single USB/BLE connection.
        connect_guarded(&app.state::<TunerPoll>().1, || {
            connect_blocking(&app, &source, address.as_deref())
        })
    })
    .await
}

pub(crate) fn refresh_in(session: Option<&mut Session>) -> Result<Vec<ValueChange>, String> {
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
pub async fn refresh<R: Runtime>(app: AppHandle<R>) -> Result<Vec<ValueChange>, String> {
    with_session(app, refresh_in).await
}

/// Re-read a handful of parameters (Live mode's four dials). Read-only, and limited to `root\\app`.
pub(crate) fn refresh_paths_in(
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
    // one frame for all of them (Live mode's four dials were four round trips about five times a second)
    match s.client.refresh_paths_changes(&mut s.tree, paths) {
        Ok(c) => Ok(changes(c)),
        Err(e) => Err(note_link(s, e)),
    }
}

#[tauri::command]
pub async fn refresh_paths<R: Runtime>(
    paths: Vec<String>,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| refresh_paths_in(s, &paths)).await
}

/// A timeout or I/O error means the link is probably dead: remember it so cleanup does not block on it.
pub(crate) fn note_link(s: &mut Session, e: stomp_core::Error) -> String {
    if matches!(e, stomp_core::Error::Timeout | stomp_core::Error::Io(_)) {
        s.broken = true;
    }
    err(e)
}

pub(crate) fn require_editing(s: &Session) -> Result<(), String> {
    if s.editing {
        Ok(())
    } else {
        Err("editing is not enabled".into())
    }
}

pub(crate) fn changes(list: Vec<(String, Value)>) -> Vec<ValueChange> {
    list.into_iter()
        .map(|(path, value)| ValueChange { path, value })
        .collect()
}

pub(crate) fn editable(session: Option<&mut Session>) -> Result<&mut Session, String> {
    let s = session.ok_or("not connected")?;
    require_editing(s)?;
    Ok(s)
}

#[tauri::command]
pub async fn set_editing<R: Runtime>(on: bool, app: AppHandle<R>) -> Result<(), String> {
    with_session(app, move |s| set_editing_in(s, on)).await
}

pub(crate) fn set_editing_in(session: Option<&mut Session>, on: bool) -> Result<(), String> {
    if let Some(s) = session {
        s.editing = on;
    }
    Ok(())
}

#[tauri::command]
pub async fn disconnect<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    app.state::<TunerPoll>().0.fetch_add(1, Ordering::SeqCst);
    blocking(move || disconnect_in(&app.state::<AppState>())).await
}

/// End the session without waiting for a request that holds the device lock: the generation changes at
/// once (so a connect in progress is cancelled and queued commands are refused), and if the lock is busy
/// the session is closed on another thread as soon as the request lets go.
pub(crate) fn disconnect_in(state: &AppState) -> Result<(), String> {
    let mine = state.1.fetch_add(1, Ordering::SeqCst) + 1;
    match state.0.try_lock() {
        Ok(mut slot) => {
            let old = slot.take();
            drop(slot);
            close_session(old); // skips the tuner-off write when the link is known to be dead
            Ok(())
        }
        Err(std::sync::TryLockError::WouldBlock) => {
            let (slot, generation) = (state.0.clone(), state.1.clone());
            std::thread::Builder::new()
                .name("stomp-disconnect".into())
                .spawn(move || {
                    let old = slot.lock().ok().and_then(|mut s| {
                        // A newer connect owns the slot now; it closes what it replaced itself.
                        (generation.load(Ordering::SeqCst) == mine)
                            .then(|| s.take())
                            .flatten()
                    });
                    close_session(old);
                })
                .map_err(err)?;
            Ok(())
        }
        Err(e) => Err(err(e)),
    }
}
