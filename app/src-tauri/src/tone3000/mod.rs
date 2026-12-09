//! TONE3000 (tone3000.com) integration: sign in (OAuth 2.0 + PKCE through the system browser and a
//! loopback redirect), browse, and download NAM models and IRs into a local library.
//!
//! This module never talks to the pedal. Tokens stay here (the webview only sees `status`, tone and
//! model metadata); nothing secret is logged or returned. See docs/tone3000.md.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, Runtime, State};

const API: &str = "https://www.tone3000.com/api/v1";
/// The redirect URI to register with TONE3000 is `http://127.0.0.1:47615/callback`.
pub const CALLBACK_PORT: u16 = 47615;
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);
/// A NAM model is a few MB at most; an IR is smaller. Anything bigger is not what we asked for.
const MAX_DOWNLOAD_BYTES: u64 = 64 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit tested below)
// ---------------------------------------------------------------------------------------------

/// The publishable key (`client_id`). Read at run time, else baked in at build time; never committed.
fn client_id() -> Option<String> {
    pick_client_id(
        std::env::var("TONE3000_CLIENT_ID").ok(),
        option_env!("TONE3000_CLIENT_ID"),
    )
}

fn pick_client_id(run_time: Option<String>, build_time: Option<&str>) -> Option<String> {
    run_time
        .or_else(|| build_time.map(String::from))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn redirect_uri() -> String {
    format!("http://127.0.0.1:{CALLBACK_PORT}/callback")
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("system random source");
    b
}

/// PKCE (RFC 7636): the verifier and its S256 challenge.
fn pkce(verifier_bytes: &[u8]) -> (String, String) {
    let verifier = B64.encode(verifier_bytes);
    let challenge = B64.encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

fn enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn dec(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                match (
                    (b[i + 1] as char).to_digit(16),
                    (b[i + 2] as char).to_digit(16),
                ) {
                    (Some(h), Some(l)) => {
                        out.push((h * 16 + l) as u8);
                        i += 2;
                    }
                    _ => out.push(b'%'),
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What the user wants from the sign-in page.
#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct SignInOpts {
    /// Open TONE3000's own browser and come back with the tone the user picked.
    pub select: bool,
    /// `nam` or `ir`; anything else (or none) shows both.
    pub format: Option<String>,
    /// Gear types joined with `_` (for example `amp_amp-cab`).
    pub gears: Option<String>,
    /// `1`, `2` or `custom`.
    pub architecture: Option<String>,
}

fn clean_opt(v: &Option<String>, ok: impl Fn(&str) -> bool) -> Option<String> {
    v.as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && ok(s))
        .map(String::from)
}

fn authorize_url(client_id: &str, challenge: &str, state: &str, o: &SignInOpts) -> String {
    let mut q: Vec<(&str, String)> = vec![
        ("client_id", client_id.into()),
        ("redirect_uri", redirect_uri()),
        ("response_type", "code".into()),
        ("code_challenge", challenge.into()),
        ("code_challenge_method", "S256".into()),
        ("state", state.into()),
    ];
    if o.select {
        q.push(("prompt", "select_tone".into()));
        q.push(("preview", "true".into()));
        if let Some(f) = clean_opt(&o.format, |s| matches!(s, "nam" | "ir")) {
            q.push(("format", f));
        }
        if let Some(g) = clean_opt(&o.gears, |s| {
            s.chars()
                .all(|c| c.is_ascii_lowercase() || c == '-' || c == '_')
        }) {
            q.push(("gears", g));
        }
        if let Some(a) = clean_opt(&o.architecture, |s| matches!(s, "1" | "2" | "custom")) {
            q.push(("architecture", a));
        }
    }
    let qs: Vec<String> = q.iter().map(|(k, v)| format!("{k}={}", enc(v))).collect();
    format!("{API}/oauth/authorize?{}", qs.join("&"))
}

#[derive(Debug, PartialEq, Default)]
struct Callback {
    code: Option<String>,
    tone_id: Option<u64>,
    canceled: bool,
    error: Option<String>,
}

/// Read the request line of the browser's redirect. `None` means "not ours" (another path, or a
/// state that does not match): the listener keeps waiting, so a stray request cannot end the sign-in.
fn parse_callback(request_line: &str, state: &str) -> Option<Callback> {
    let mut parts = request_line.split_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    let target = parts.next()?;
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != "/callback" {
        return None;
    }
    let mut cb = Callback::default();
    let mut got_state = None;
    for kv in query.split('&') {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        let v = dec(v);
        match k {
            "code" => cb.code = Some(v),
            "state" => got_state = Some(v),
            "tone_id" => cb.tone_id = v.parse().ok(),
            "canceled" => cb.canceled = v == "true",
            "error" => cb.error = Some(v),
            _ => {}
        }
    }
    (got_state.as_deref() == Some(state)).then_some(cb)
}

/// A file name that is safe on every platform and cannot leave the library folder.
fn sanitize(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric()
                || matches!(
                    c,
                    ' ' | '-' | '_' | '.' | '(' | ')' | '[' | ']' | '+' | '#' | '\''
                )
            {
                c
            } else {
                '_'
            }
        })
        .collect();
    let s = s.trim().trim_start_matches('.').trim();
    let s: String = s.chars().take(80).collect();
    let s = s.trim().to_string();
    if s.is_empty() {
        "tone".into()
    } else {
        s
    }
}

/// Library sub-folder and extension for a TONE3000 format.
fn kind_of(format: &str) -> Option<(&'static str, &'static str)> {
    match format {
        "nam" => Some(("models", "nam")),
        "ir" => Some(("irs", "wav")),
        _ => None,
    }
}

/// Check what came down is the file we expect, not an HTML error page.
fn looks_like(ext: &str, head: &[u8]) -> bool {
    match ext {
        "nam" => head.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'{'),
        "wav" => head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"WAVE",
        _ => false,
    }
}

/// `scheme://host[:port]` of a URL.
fn origin(url: &str) -> &str {
    let after = url.find("://").map(|i| i + 3).unwrap_or(0);
    &url[..url[after..]
        .find('/')
        .map(|i| after + i)
        .unwrap_or(url.len())]
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------------------------
// Session (tokens on disk, owner-only)
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone)]
struct Session {
    access_token: String,
    refresh_token: String,
    expires_at: u64,
    /// Public profile shown in the UI (username, avatar); no secrets.
    user: Value,
}

pub struct Tone3000State {
    /// One agent for every request, so connections (and TLS sessions) are reused.
    http: Http,
    /// The tone the screen looked at last, so downloading one of its models needs no second lookup.
    last: Mutex<Option<(u64, Selection)>>,
    session: Mutex<Option<Session>>,
    loaded: AtomicBool,
    signing_in: AtomicBool,
    cancel: AtomicBool,
}

impl Default for Tone3000State {
    fn default() -> Self {
        Tone3000State {
            http: Http::new(API),
            last: Mutex::new(None),
            session: Mutex::new(None),
            loaded: AtomicBool::new(false),
            signing_in: AtomicBool::new(false),
            cancel: AtomicBool::new(false),
        }
    }
}

impl Tone3000State {
    fn remember(&self, tone_id: u64, sel: &Selection) {
        if let Ok(mut l) = self.last.lock() {
            *l = Some((tone_id, sel.clone()));
        }
    }
    fn recall(&self, tone_id: u64) -> Option<Selection> {
        let l = self.last.lock().ok()?;
        l.as_ref()
            .filter(|(id, _)| *id == tone_id)
            .map(|(_, s)| s.clone())
    }
}

fn base_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|e| e.to_string())
        .map(|p| p.join("tone3000"))
}

fn session_path(dir: &Path) -> PathBuf {
    dir.join("session.json")
}

fn save_session(dir: &Path, s: &Session) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = session_path(dir);
    let body = serde_json::to_vec(s).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&path)
            .map_err(|e| e.to_string())?;
        f.write_all(&body).map_err(|e| e.to_string())
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&path, body).map_err(|e| e.to_string())
    }
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

#[derive(Serialize)]
pub struct Status {
    /// False in a build with no TONE3000 key: the UI explains instead of failing.
    pub configured: bool,
    pub signed_in: bool,
    pub user: Value,
    pub library_dir: String,
}

fn load_session(dir: &Path, st: &Tone3000State) -> Result<(), String> {
    if st.loaded.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    if let Some(s) = std::fs::read(session_path(dir))
        .ok()
        .and_then(|b| serde_json::from_slice::<Session>(&b).ok())
    {
        *st.session.lock().unwrap() = Some(s);
    }
    Ok(())
}

/// A valid access token, refreshed first when it is about to expire.
fn fresh_token_in(
    dir: &Path,
    st: &Tone3000State,
    http: &Http,
    cid: Option<String>,
) -> Result<String, String> {
    load_session(dir, st)?;
    let mut g = st.session.lock().unwrap();
    let cur = g.clone().ok_or("Sign in to TONE3000 first.")?;
    if cur.expires_at > now() + 60 {
        return Ok(cur.access_token);
    }
    let cid = cid.ok_or("This build has no TONE3000 key.")?;
    match http.token(&[
        ("grant_type", "refresh_token"),
        ("refresh_token", &cur.refresh_token),
        ("client_id", &cid),
    ]) {
        Ok(mut s) => {
            if s.refresh_token.is_empty() {
                s.refresh_token = cur.refresh_token;
            }
            s.user = cur.user;
            save_session(dir, &s)?;
            let t = s.access_token.clone();
            *g = Some(s);
            Ok(t)
        }
        Err(e) if e == "invalid_grant" => {
            *g = None;
            let _ = std::fs::remove_file(session_path(dir));
            Err("Your TONE3000 session expired. Sign in again.".into())
        }
        Err(e) => Err(e),
    }
}

fn status_in(dir: &Path, st: &Tone3000State, configured: bool) -> Result<Status, String> {
    load_session(dir, st)?;
    let g = st.session.lock().unwrap();
    Ok(Status {
        configured,
        signed_in: g.is_some(),
        user: g.as_ref().map(|s| s.user.clone()).unwrap_or(Value::Null),
        library_dir: library_dir(dir).to_string_lossy().into_owned(),
    })
}

#[tauri::command]
pub async fn tone3000_status<R: Runtime>(app: AppHandle<R>) -> Result<Status, String> {
    // Async: the first call reads the saved session from disk.
    tauri::async_runtime::spawn_blocking(move || {
        status_in(
            &base_dir(&app)?,
            &app.state::<Tone3000State>(),
            client_id().is_some(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize, Clone)]
pub struct Selection {
    pub tone: Value,
    pub models: Vec<Value>,
}

/// After the redirect: exchange the code, store the session and, for a tone pick, fetch the tone.
fn finish_sign_in(
    http: &Http,
    cid: &str,
    cb: Callback,
    verifier: &str,
    opts: &SignInOpts,
    dir: &Path,
    st: &Tone3000State,
) -> Result<Option<Selection>, String> {
    if let Some(e) = cb.error {
        return Err(if e == "access_denied" {
            "You declined the sign-in.".into()
        } else {
            format!("TONE3000 refused the sign-in ({e}).")
        });
    }
    let Some(code) = cb.code else {
        return Ok(None); // closed before signing in
    };
    let mut s = http.token(&[
        ("grant_type", "authorization_code"),
        ("code", &code),
        ("code_verifier", verifier),
        ("redirect_uri", &redirect_uri()),
        ("client_id", cid),
    ])?;
    let me = http.get(&s.access_token, "/user")?;
    s.user = json!({ "username": me.get("username"), "display_name": me.get("display_name"), "avatar_url": me.get("avatar_url"), "url": me.get("url") });
    save_session(dir, &s)?;
    let token = s.access_token.clone();
    st.loaded.store(true, Ordering::SeqCst);
    *st.session.lock().unwrap() = Some(s);
    match (opts.select && !cb.canceled, cb.tone_id) {
        (true, Some(id)) => fetch_selection(http, &token, id).map(Some),
        _ => Ok(None),
    }
}

fn fetch_selection(http: &Http, token: &str, tone_id: u64) -> Result<Selection, String> {
    Ok(Selection {
        tone: http.get(token, &format!("/tones/{tone_id}"))?,
        models: http.models(token, tone_id)?,
    })
}

const SIGN_IN_WINDOW: &str = "tone3000";

/// TONE3000's sign-in and tone browser open in a window of this app (it has no access to the app's own
/// commands: the `default` capability names the main window only). If that window cannot be made, the
/// system browser is used. Closing the window cancels the sign-in.
#[cfg(not(any(target_os = "ios", target_os = "android")))]
fn open_sign_in<R: Runtime>(app: &AppHandle<R>, url: &str) -> Result<(), String> {
    // coverage: opens a real window/browser.
    use tauri::{WebviewUrl, WebviewWindowBuilder, WindowEvent};
    let parsed = url
        .parse()
        .map_err(|e| format!("Bad sign-in address: {e}"))?;
    match WebviewWindowBuilder::new(app, SIGN_IN_WINDOW, WebviewUrl::External(parsed))
        .title("TONE3000")
        .inner_size(480.0, 760.0)
        .build()
    {
        Ok(win) => {
            let handle = app.clone();
            win.on_window_event(move |e| {
                if matches!(e, WindowEvent::Destroyed) {
                    handle
                        .state::<Tone3000State>()
                        .cancel
                        .store(true, Ordering::SeqCst);
                }
            });
            Ok(())
        }
        Err(_) => open::that(url).map_err(|e| format!("Could not open your browser: {e}")),
    }
}

fn close_sign_in<R: Runtime>(app: &AppHandle<R>) {
    // coverage: needs a live window.
    if let Some(w) = app.get_webview_window(SIGN_IN_WINDOW) {
        let _ = w.destroy();
    }
}

/// Open the sign-in window, wait for the redirect, exchange the code. With `select` the result is the tone
/// the user picked (with its models); without it just signs in.
async fn tokio_sleep_ms(ms: u64) {
    // coverage: async runtime glue.
    let _ =
        tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_millis(ms)))
            .await;
}

/// Take the one sign-in slot. A sign-in the screen no longer shows (the sheet was closed, the browser tab
/// was too) is still listening: end it and start this one, rather than refusing until it times out. The slot
/// is given back when the returned guard drops, however the sign-in ends (an error, or the task panicking).
async fn claim_sign_in(st: &Tone3000State) -> Result<crate::ClearOnDrop<'_>, String> {
    if st.signing_in.load(Ordering::SeqCst) {
        st.cancel.store(true, Ordering::SeqCst);
        for _ in 0..40 {
            if !st.signing_in.load(Ordering::SeqCst) {
                break;
            }
            tokio_sleep_ms(50).await;
        }
    }
    if st.signing_in.swap(true, Ordering::SeqCst) {
        return Err(
            "Already waiting for TONE3000 in your browser. Press Cancel, then try again.".into(),
        );
    }
    st.cancel.store(false, Ordering::SeqCst);
    Ok(crate::ClearOnDrop(&st.signing_in))
}

/// The blocking part of a sign-in, on the bound redirect `listener`: show the sign-in page (`open`), wait for
/// the redirect, close the page, exchange the code. `dir` is asked for only once the redirect has come.
#[allow(clippy::too_many_arguments)]
fn sign_in_blocking(
    cid: &str,
    opts: &SignInOpts,
    st: &Tone3000State,
    listener: TcpListener,
    timeout: Duration,
    open: impl FnOnce(&str) -> Result<(), String>,
    close: impl FnOnce(),
    dir: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<Option<Selection>, String> {
    let (verifier, challenge) = pkce(&random_bytes::<48>());
    let state = B64.encode(random_bytes::<18>());
    open(&authorize_url(cid, &challenge, &state, opts))?;
    let cb = wait_for_callback(&listener, &state, &st.cancel, timeout);
    close();
    let cb = cb?;
    drop(listener);
    finish_sign_in(&st.http, cid, cb, &verifier, opts, &dir()?, st)
}

#[tauri::command]
pub async fn tone3000_sign_in<R: Runtime>(
    app: AppHandle<R>,
    st: State<'_, Tone3000State>,
    opts: SignInOpts,
) -> Result<Option<Selection>, String> {
    // coverage: the fixed callback port and a real browser window; `claim_sign_in` and `sign_in_blocking` are tested.
    let cid = client_id().ok_or("This build has no TONE3000 key (set TONE3000_CLIENT_ID).")?;
    let _clear = claim_sign_in(&st).await?;
    let app2 = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || -> Result<Option<Selection>, String> {
        let st = app2.state::<Tone3000State>();
        let listener = TcpListener::bind(("127.0.0.1", CALLBACK_PORT))
            .map_err(|e| format!("Port {CALLBACK_PORT} is busy, so sign-in cannot start ({e})."))?;
        sign_in_blocking(
            &cid,
            &opts,
            &st,
            listener,
            SIGN_IN_TIMEOUT,
            |url| {
                #[cfg(not(any(target_os = "ios", target_os = "android")))]
                return open_sign_in(&app2, url);
                #[cfg(any(target_os = "ios", target_os = "android"))]
                return Err("Signing in to TONE3000 is not available on this device yet.".into());
            },
            || close_sign_in(&app2),
            || base_dir(&app2),
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Ok(Some(sel)) = &res {
        if let Some(id) = sel.tone.get("id").and_then(Value::as_u64) {
            st.remember(id, sel);
        }
    }
    res
}

#[tauri::command]
pub fn tone3000_cancel_sign_in(st: State<'_, Tone3000State>) {
    st.cancel.store(true, Ordering::SeqCst);
}

fn sign_out_in(dir: &Path, st: &Tone3000State) -> Result<(), String> {
    load_session(dir, st)?;
    *st.session.lock().unwrap() = None;
    match std::fs::remove_file(session_path(dir)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn tone3000_sign_out<R: Runtime>(
    app: AppHandle<R>,
    st: State<'_, Tone3000State>,
) -> Result<(), String> {
    sign_out_in(&base_dir(&app)?, &st)
}

/// The API path and query for a tone list tab.
fn tones_request(
    tab: &str,
    query: &str,
    format: &Option<String>,
    page: u32,
) -> Result<String, String> {
    let path = match tab {
        "favorites" => "/tones/favorited",
        "created" => "/tones/created",
        "downloaded" => "/tones/downloaded",
        "search" => "/tones/search",
        _ => return Err("unknown tab".into()),
    };
    let mut q = format!("?page={}&page_size=24", page.clamp(1, 1000));
    if !query.trim().is_empty() {
        q.push_str(&format!("&query={}", enc(query.trim())));
    }
    if tab == "search" {
        if let Some(f) = clean_opt(format, |s| matches!(s, "nam" | "ir")) {
            q.push_str(&format!("&format={f}"));
        }
    }
    Ok(format!("{path}{q}"))
}

/// One page of a tone list (`path_and_query` from `tones_request`), with a fresh token.
fn tones_in(
    dir: &Path,
    st: &Tone3000State,
    cid: Option<String>,
    path_and_query: &str,
) -> Result<Value, String> {
    let token = fresh_token_in(dir, st, &st.http, cid)?;
    st.http.get(&token, path_and_query)
}

/// One tone with its models; remembered so downloading one of them needs no second lookup.
fn tone_in(
    dir: &Path,
    st: &Tone3000State,
    cid: Option<String>,
    tone_id: u64,
) -> Result<Selection, String> {
    let token = fresh_token_in(dir, st, &st.http, cid)?;
    let sel = fetch_selection(&st.http, &token, tone_id)?;
    st.remember(tone_id, &sel);
    Ok(sel)
}

/// Download one model of a tone into the library under `dir`.
fn download_in(
    dir: &Path,
    st: &Tone3000State,
    cid: Option<String>,
    tone_id: u64,
    model_id: u64,
) -> Result<LibraryItem, String> {
    let token = fresh_token_in(dir, st, &st.http, cid)?;
    save_model_from(
        &st.http,
        &token,
        &library_dir(dir),
        tone_id,
        model_id,
        st.recall(tone_id),
    )
}

/// `tab` is `favorites`, `created`, `downloaded` or `search`.
#[tauri::command]
pub async fn tone3000_tones<R: Runtime>(
    app: AppHandle<R>,
    tab: String,
    query: String,
    format: Option<String>,
    page: u32,
) -> Result<Value, String> {
    let path_and_query = tones_request(&tab, &query, &format, page)?;
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Tone3000State>();
        tones_in(&base_dir(&app)?, &st, client_id(), &path_and_query)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tone3000_tone<R: Runtime>(
    app: AppHandle<R>,
    tone_id: u64,
) -> Result<Selection, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Tone3000State>();
        tone_in(&base_dir(&app)?, &st, client_id(), tone_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tone3000_download<R: Runtime>(
    app: AppHandle<R>,
    tone_id: u64,
    model_id: u64,
) -> Result<LibraryItem, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Tone3000State>();
        download_in(&base_dir(&app)?, &st, client_id(), tone_id, model_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tone3000_library<R: Runtime>(app: AppHandle<R>) -> Result<Vec<LibraryItem>, String> {
    // Async so the folder scan runs off the UI thread.
    tauri::async_runtime::spawn_blocking(move || Ok(list_library(&library_dir(&base_dir(&app)?))))
        .await
        .map_err(|e| e.to_string())?
}

fn library_delete_in(lib: &Path, id: &str) -> Result<(), String> {
    let p = library_path(lib, id).ok_or("Not a library file.")?;
    std::fs::remove_file(&p).map_err(|e| e.to_string())?;
    let mut side = p.as_os_str().to_owned();
    side.push(".json");
    let _ = std::fs::remove_file(PathBuf::from(side));
    // A folder this was the last file of goes too.
    if let Some(parent) = p.parent().filter(|d| d.parent() != Some(lib) && *d != lib) {
        let _ = std::fs::remove_dir(parent);
    }
    Ok(())
}

/// Move a library file into a folder (new names create it; empty puts the file back at the top).
#[tauri::command]
pub async fn tone3000_library_move<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    folder: String,
) -> Result<LibraryItem, String> {
    tauri::async_runtime::spawn_blocking(move || {
        library::move_in(&library_dir(&base_dir(&app)?), &id, &folder)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tone3000_library_delete<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        library_delete_in(&library_dir(&base_dir(&app)?), &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Ask which `.nam` and `.wav` files to add (the system file dialog, several at once) and copy them into the library,
/// sorted by extension. Resolves to `None` when the user cancelled.
#[tauri::command]
pub async fn tone3000_library_import<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Option<ImportReport>, String> {
    // coverage: opens a real system dialog; the copying is `import_files_in`, tested on its own.
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let lib = library_dir(&base_dir(&app)?);
        let (tx, rx) = std::sync::mpsc::channel();
        app.dialog()
            .file()
            .add_filter("NAM models, IRs and zips of them", &["nam", "wav", "zip"])
            .pick_files(move |p| drop(tx.send(p)));
        let chosen = tauri::async_runtime::spawn_blocking(move || rx.recv())
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        let Some(files) = chosen else {
            return Ok(None);
        };
        let paths: Vec<PathBuf> = files
            .into_iter()
            .filter_map(|f| f.into_path().ok())
            .collect();
        tauri::async_runtime::spawn_blocking(move || Some(import_files_in(&lib, &paths)))
            .await
            .map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("Importing files is not available on this device yet.".into())
    }
}

#[tauri::command]
pub fn tone3000_open_library<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    // coverage: opens the OS file manager.
    let lib = library_dir(&base_dir(&app)?);
    std::fs::create_dir_all(&lib).map_err(|e| e.to_string())?;
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    return open::that(&lib).map_err(|e| e.to_string());
    #[cfg(any(target_os = "ios", target_os = "android"))]
    Err("Not available on this device.".into())
}

/// The bytes of a file in the library folder `dir` (`irs` or `models`), for sending to the pedal. Refuses any other
/// id, and anything over the download cap, so a path from the UI can only ever name a file in that folder.
fn read_library_file(lib: &Path, id: &str, dir: &str, what: &str) -> Result<Vec<u8>, String> {
    if id.split_once('/').map(|(d, _)| d) != Some(dir) {
        return Err(format!("Only {what}s can be sent here."));
    }
    let p = library_path(lib, id).ok_or("Not a library file.")?;
    let len = std::fs::metadata(&p)
        .map_err(|_| format!("That {what} is no longer in the library."))?
        .len();
    if len > MAX_DOWNLOAD_BYTES {
        return Err("That file is larger than 64 MB.".into());
    }
    std::fs::read(&p).map_err(|e| e.to_string())
}

fn read_library_ir(lib: &Path, id: &str) -> Result<Vec<u8>, String> {
    read_library_file(lib, id, "irs", "IR")
}

/// For `upload_ir` in lib.rs: the bytes of library IR `id`.
pub fn library_ir_bytes<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<Vec<u8>, String> {
    read_library_ir(&library_dir(&base_dir(app)?), id)
}

/// For `upload_model`: the bytes of library model `id` (`models/<name>.nam`).
pub fn library_model_bytes<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<Vec<u8>, String> {
    read_library_file(&library_dir(&base_dir(app)?), id, "models", "model")
}

/// For `download_model`: put a model read back off the pedal into the library (folder "From pedal").
pub fn library_add_model<R: Runtime>(
    app: &AppHandle<R>,
    name: &str,
    bytes: &[u8],
) -> Result<LibraryItem, String> {
    library::add_model_bytes(&library_dir(&base_dir(app)?), "From pedal", name, bytes)
}

/// Open a tone3000.com page in the system browser (the webview does not follow external links).
#[tauri::command]
pub fn tone3000_open_url(url: String) -> Result<(), String> {
    if !is_tone3000_page(&url) {
        return Err("Only tone3000.com pages can be opened from here.".into());
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    return open::that(&url).map_err(|e| e.to_string());
    #[cfg(any(target_os = "ios", target_os = "android"))]
    Err("Not available on this device.".into())
}

fn is_tone3000_page(url: &str) -> bool {
    matches!(
        origin(url),
        "https://www.tone3000.com" | "https://tone3000.com"
    ) && !url.contains(['\r', '\n', ' '])
}

mod callback;
mod http;
mod library;
use callback::*;
use http::*;
pub use library::LibraryItem;
use library::*;

#[cfg(test)]
mod tests;
