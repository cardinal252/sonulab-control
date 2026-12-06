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
use tauri::{AppHandle, Manager, State};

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

#[derive(Default)]
pub struct Tone3000State {
    session: Mutex<Option<Session>>,
    loaded: AtomicBool,
    signing_in: AtomicBool,
    cancel: AtomicBool,
}

fn base_dir(app: &AppHandle) -> Result<PathBuf, String> {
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
// HTTP
// ---------------------------------------------------------------------------------------------

struct Http {
    api: String,
    agent: ureq::Agent,
}

impl Http {
    fn new(api: &str) -> Self {
        let cfg = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(60)))
            .http_status_as_error(false)
            .build();
        Http {
            api: api.trim_end_matches('/').to_string(),
            agent: cfg.into(),
        }
    }

    fn json(resp: &mut ureq::http::Response<ureq::Body>) -> (u16, Value) {
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    fn error_text(status: u16, body: &Value) -> String {
        let msg = body
            .get("error_description")
            .or_else(|| body.get("message"))
            .or_else(|| body.get("error"))
            .and_then(Value::as_str);
        match msg {
            Some(m) => format!("TONE3000 said: {m}"),
            None => format!("TONE3000 returned HTTP {status}"),
        }
    }

    fn token(&self, form: &[(&str, &str)]) -> Result<Session, String> {
        let mut r = self
            .agent
            .post(&format!("{}/oauth/token", self.api))
            .send_form(form.iter().copied())
            .map_err(|e| format!("Could not reach TONE3000: {e}"))?;
        let (status, body) = Self::json(&mut r);
        if status != 200 {
            if body.get("error").and_then(Value::as_str) == Some("invalid_grant") {
                return Err("invalid_grant".into());
            }
            return Err(Self::error_text(status, &body));
        }
        let s = |k: &str| body.get(k).and_then(Value::as_str).map(String::from);
        Ok(Session {
            access_token: s("access_token").ok_or("TONE3000 sent no access token")?,
            refresh_token: s("refresh_token").unwrap_or_default(),
            expires_at: now()
                + body
                    .get("expires_in")
                    .and_then(Value::as_u64)
                    .unwrap_or(3600),
            user: Value::Null,
        })
    }

    fn get(&self, token: &str, path_and_query: &str) -> Result<Value, String> {
        let mut r = self
            .agent
            .get(&format!("{}{}", self.api, path_and_query))
            .header("Authorization", &format!("Bearer {token}"))
            .call()
            .map_err(|e| format!("Could not reach TONE3000: {e}"))?;
        let (status, body) = Self::json(&mut r);
        match status {
            200 => Ok(body),
            401 => Err("Your TONE3000 session ended. Sign in again.".into()),
            404 => Err("TONE3000 does not have that (it may be private or deleted).".into()),
            429 => Err("TONE3000 is rate limiting this app. Try again in a minute.".into()),
            _ => Err(Self::error_text(status, &body)),
        }
    }

    /// Every model of a tone (pages of up to 100).
    fn models(&self, token: &str, tone_id: u64) -> Result<Vec<Value>, String> {
        let mut out = Vec::new();
        for page in 1..=20 {
            let body = self.get(
                token,
                &format!("/models?tone_id={tone_id}&page={page}&page_size=100"),
            )?;
            if let Some(a) = body.get("data").and_then(Value::as_array) {
                out.extend(a.iter().cloned());
            }
            if page >= body.get("total_pages").and_then(Value::as_u64).unwrap_or(1) {
                break;
            }
        }
        Ok(out)
    }

    /// Download a model file. The bearer token only goes to tone3000.com, and only over https.
    fn download(&self, token: &str, url: &str) -> Result<Vec<u8>, String> {
        // Plain http is only accepted for the loopback stand-in the tests use.
        let loopback = self.api.starts_with("http://127.0.0.1") && origin(url) == origin(&self.api);
        if !(url.starts_with("https://") || loopback) {
            return Err("TONE3000 gave a download link that is not https.".into());
        }
        let ours = matches!(
            origin(url),
            "https://www.tone3000.com" | "https://tone3000.com"
        );
        let mut req = self.agent.get(url);
        if ours || loopback {
            req = req.header("Authorization", &format!("Bearer {token}"));
        }
        let mut r = req.call().map_err(|e| format!("Download failed: {e}"))?;
        let status = r.status().as_u16();
        if status != 200 {
            return Err(format!("Download failed (HTTP {status})."));
        }
        let mut buf = Vec::new();
        r.body_mut()
            .as_reader()
            .take(MAX_DOWNLOAD_BYTES + 1)
            .read_to_end(&mut buf)
            .map_err(|e| format!("Download failed: {e}"))?;
        if buf.len() as u64 > MAX_DOWNLOAD_BYTES {
            return Err("That file is larger than 64 MB, so it was not saved.".into());
        }
        Ok(buf)
    }
}

// ---------------------------------------------------------------------------------------------
// Loopback redirect
// ---------------------------------------------------------------------------------------------

const PAGE_OK: &str = "<!doctype html><meta charset=utf-8><title>Signed in</title><body style=\"font:16px system-ui;margin:3em\"><h2>You are signed in to TONE3000</h2><p>You can close this tab and go back to StompStation Control.</p>";
const PAGE_FAIL: &str = "<!doctype html><meta charset=utf-8><title>Not signed in</title><body style=\"font:16px system-ui;margin:3em\"><h2>TONE3000 did not sign you in</h2><p>Go back to StompStation Control and try again.</p>";

fn reply(s: &mut TcpStream, status: &str, body: &str) {
    let _ = write!(s, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}", body.len());
}

fn serve_one(mut s: TcpStream, state: &str) -> Option<Callback> {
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

fn wait_for_callback(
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

// ---------------------------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Debug, PartialEq)]
pub struct LibraryItem {
    /// `models/<file>` or `irs/<file>`: what to pass to `tone3000_library_delete`.
    pub id: String,
    pub kind: String,
    pub file: String,
    pub bytes: u64,
    /// Where it came from (tone, creator, licence); `None` for a file the user dropped in themselves.
    pub meta: Option<Value>,
}

fn library_dir(base: &Path) -> PathBuf {
    base.join("library")
}

fn list_library(lib: &Path) -> Vec<LibraryItem> {
    let mut out = Vec::new();
    for (dir, exts) in [("models", &["nam"][..]), ("irs", &["wav"][..])] {
        let Ok(rd) = std::fs::read_dir(lib.join(dir)) else {
            continue;
        };
        for e in rd.flatten() {
            let p = e.path();
            let ext = p
                .extension()
                .and_then(|x| x.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !exts.contains(&ext.as_str()) {
                continue;
            }
            let Some(file) = p.file_name().and_then(|f| f.to_str()).map(String::from) else {
                continue;
            };
            let meta = std::fs::read(p.with_extension(format!("{ext}.json")))
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok());
            out.push(LibraryItem {
                id: format!("{dir}/{file}"),
                kind: dir.into(),
                bytes: e.metadata().map(|m| m.len()).unwrap_or(0),
                file,
                meta,
            });
        }
    }
    out.sort_by(|a, b| {
        a.kind
            .cmp(&b.kind)
            .then(a.file.to_lowercase().cmp(&b.file.to_lowercase()))
    });
    out
}

/// Resolve a library id to a path, refusing anything that is not `models/<name>.nam` or `irs/<name>.wav`.
fn library_path(lib: &Path, id: &str) -> Option<PathBuf> {
    let (dir, file) = id.split_once('/')?;
    let ext = match dir {
        "models" => "nam",
        "irs" => "wav",
        _ => return None,
    };
    let ok = !file.is_empty()
        && !file.contains(['/', '\\'])
        && !file.starts_with('.')
        && file != ".."
        && file.to_ascii_lowercase().ends_with(&format!(".{ext}"));
    ok.then(|| lib.join(dir).join(file))
}

/// Download one model of a tone into the library and return its item.
fn save_model(
    http: &Http,
    token: &str,
    lib: &Path,
    tone_id: u64,
    model_id: u64,
) -> Result<LibraryItem, String> {
    let tone = http.get(token, &format!("/tones/{tone_id}"))?;
    let format = tone.get("format").and_then(Value::as_str).unwrap_or("nam");
    let (dir, ext) = kind_of(format).ok_or_else(|| {
        format!("The pedal cannot use the “{format}” format; only NAM models and IRs.")
    })?;
    let models = http.models(token, tone_id)?;
    let model = models
        .iter()
        .find(|m| m.get("id").and_then(Value::as_u64) == Some(model_id))
        .ok_or("That model is not part of this tone.")?;
    let url = model
        .get("model_url")
        .and_then(Value::as_str)
        .ok_or("TONE3000 sent no download link for that model.")?;
    let bytes = http.download(token, url)?;
    if !looks_like(ext, &bytes[..bytes.len().min(16)]) {
        return Err(format!(
            "What TONE3000 sent is not a .{ext} file, so it was not saved."
        ));
    }
    let title = tone.get("title").and_then(Value::as_str).unwrap_or("tone");
    let mname = model.get("name").and_then(Value::as_str).unwrap_or("");
    let stem = if mname.is_empty() || mname == title {
        sanitize(title)
    } else {
        sanitize(&format!("{title} - {mname}"))
    };
    let file = format!("{stem} [{model_id}].{ext}");
    let folder = lib.join(dir);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = folder.join(&file);
    let tmp = folder.join(format!(".{file}.part"));
    std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    let user = tone.get("user").cloned().unwrap_or(Value::Null);
    let meta = json!({
        "tone_id": tone_id, "model_id": model_id, "title": title, "model_name": mname,
        "format": format, "gear": tone.get("gear"), "license": tone.get("license"),
        "size": model.get("size"), "architecture": model.get("architecture"),
        "creator": user.get("display_name").filter(|v| !v.is_null()).or_else(|| user.get("username")),
        "creator_url": user.get("url"), "tone_url": tone.get("url"), "downloaded_at": now(),
    });
    let _ = std::fs::write(
        path.with_extension(format!("{ext}.json")),
        serde_json::to_vec_pretty(&meta).unwrap_or_default(),
    );
    Ok(LibraryItem {
        id: format!("{dir}/{file}"),
        kind: dir.into(),
        file,
        bytes: bytes.len() as u64,
        meta: Some(meta),
    })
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
fn fresh_token(app: &AppHandle, st: &Tone3000State, http: &Http) -> Result<String, String> {
    // coverage: needs an AppHandle for the data folder; `fresh_token_in` is tested.
    fresh_token_in(&base_dir(app)?, st, http, client_id())
}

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
pub fn tone3000_status(app: AppHandle, st: State<'_, Tone3000State>) -> Result<Status, String> {
    // coverage: Tauri command wrapper; `status_in` is tested.
    status_in(&base_dir(&app)?, &st, client_id().is_some())
}

#[derive(Serialize)]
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
fn open_sign_in(app: &AppHandle, url: &str) -> Result<(), String> {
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

fn close_sign_in(app: &AppHandle) {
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

#[tauri::command]
pub async fn tone3000_sign_in(
    app: AppHandle,
    st: State<'_, Tone3000State>,
    opts: SignInOpts,
) -> Result<Option<Selection>, String> {
    // coverage: needs an AppHandle, the fixed callback port and a browser; `finish_sign_in` and `wait_for_callback` are tested.
    let cid = client_id().ok_or("This build has no TONE3000 key (set TONE3000_CLIENT_ID).")?;
    // A sign-in the screen no longer shows (the sheet was closed, the browser tab was too) is still
    // listening: end it and start this one, rather than refusing until it times out.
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
    let app2 = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || -> Result<Option<Selection>, String> {
        let st = app2.state::<Tone3000State>();
        let listener = TcpListener::bind(("127.0.0.1", CALLBACK_PORT))
            .map_err(|e| format!("Port {CALLBACK_PORT} is busy, so sign-in cannot start ({e})."))?;
        let (verifier, challenge) = pkce(&random_bytes::<48>());
        let state = B64.encode(random_bytes::<18>());
        let url = authorize_url(&cid, &challenge, &state, &opts);
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        open_sign_in(&app2, &url)?;
        #[cfg(any(target_os = "ios", target_os = "android"))]
        return Err("Signing in to TONE3000 is not available on this device yet.".into());
        let cb = wait_for_callback(&listener, &state, &st.cancel, SIGN_IN_TIMEOUT);
        close_sign_in(&app2);
        let cb = cb?;
        drop(listener);
        finish_sign_in(
            &Http::new(API),
            &cid,
            cb,
            &verifier,
            &opts,
            &base_dir(&app2)?,
            &st,
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    st.signing_in.store(false, Ordering::SeqCst);
    res
}

#[tauri::command]
pub fn tone3000_cancel_sign_in(st: State<'_, Tone3000State>) {
    // coverage: Tauri command wrapper.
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
pub fn tone3000_sign_out(app: AppHandle, st: State<'_, Tone3000State>) -> Result<(), String> {
    // coverage: Tauri command wrapper; `sign_out_in` is tested.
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

/// `tab` is `favorites`, `created`, `downloaded` or `search`.
#[tauri::command]
pub async fn tone3000_tones(
    app: AppHandle,
    tab: String,
    query: String,
    format: Option<String>,
    page: u32,
) -> Result<Value, String> {
    // coverage: needs an AppHandle and the network; `tones_request` and `Http::get` are tested.
    let path_and_query = tones_request(&tab, &query, &format, page)?;
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Tone3000State>();
        let http = Http::new(API);
        let token = fresh_token(&app, &st, &http)?;
        http.get(&token, &path_and_query)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tone3000_tone(app: AppHandle, tone_id: u64) -> Result<Selection, String> {
    // coverage: needs an AppHandle and the network; `fetch_selection` is tested.
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Tone3000State>();
        let http = Http::new(API);
        let token = fresh_token(&app, &st, &http)?;
        fetch_selection(&http, &token, tone_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tone3000_download(
    app: AppHandle,
    tone_id: u64,
    model_id: u64,
) -> Result<LibraryItem, String> {
    // coverage: needs an AppHandle and the network; `save_model` is tested.
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Tone3000State>();
        let http = Http::new(API);
        let token = fresh_token(&app, &st, &http)?;
        save_model(
            &http,
            &token,
            &library_dir(&base_dir(&app)?),
            tone_id,
            model_id,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn tone3000_library(app: AppHandle) -> Result<Vec<LibraryItem>, String> {
    // coverage: Tauri command wrapper; `list_library` is tested.
    Ok(list_library(&library_dir(&base_dir(&app)?)))
}

fn library_delete_in(lib: &Path, id: &str) -> Result<(), String> {
    let p = library_path(lib, id).ok_or("Not a library file.")?;
    std::fs::remove_file(&p).map_err(|e| e.to_string())?;
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
    let _ = std::fs::remove_file(p.with_extension(format!("{ext}.json")));
    Ok(())
}

#[tauri::command]
pub fn tone3000_library_delete(app: AppHandle, id: String) -> Result<(), String> {
    // coverage: Tauri command wrapper; `library_delete_in` is tested.
    library_delete_in(&library_dir(&base_dir(&app)?), &id)
}

#[tauri::command]
pub fn tone3000_open_library(app: AppHandle) -> Result<(), String> {
    // coverage: opens the OS file manager.
    let lib = library_dir(&base_dir(&app)?);
    std::fs::create_dir_all(&lib).map_err(|e| e.to_string())?;
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    return open::that(&lib).map_err(|e| e.to_string());
    #[cfg(any(target_os = "ios", target_os = "android"))]
    Err("Not available on this device.".into())
}

/// The bytes of an IR in the library (`irs/<name>.wav`), for sending to the pedal. Refuses any other id, and
/// anything over the download cap, so a path from the UI can only ever name a file in the IR folder.
fn read_library_ir(lib: &Path, id: &str) -> Result<Vec<u8>, String> {
    if !id.starts_with("irs/") {
        return Err("Only IRs can be sent here.".into());
    }
    let p = library_path(lib, id).ok_or("Not a library file.")?;
    let len = std::fs::metadata(&p)
        .map_err(|_| "That IR is no longer in the library.".to_string())?
        .len();
    if len > MAX_DOWNLOAD_BYTES {
        return Err("That file is larger than 64 MB.".into());
    }
    std::fs::read(&p).map_err(|e| e.to_string())
}

/// For `upload_ir` in lib.rs: the bytes of library IR `id`.
pub fn library_ir_bytes(app: &AppHandle, id: &str) -> Result<Vec<u8>, String> {
    // coverage: needs an AppHandle; `read_library_ir` is tested.
    read_library_ir(&library_dir(&base_dir(app)?), id)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_matches_rfc7636_example() {
        // RFC 7636 appendix B: this verifier must give this challenge.
        let verifier_bytes: [u8; 32] = [
            116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212,
            37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
        ];
        let (v, c) = pkce(&verifier_bytes);
        assert_eq!(v, "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
        assert_eq!(c, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn random_pkce_is_valid_length_and_unique() {
        let (a, _) = pkce(&random_bytes::<48>());
        let (b, _) = pkce(&random_bytes::<48>());
        assert!((43..=128).contains(&a.len()));
        assert_ne!(a, b);
    }

    #[test]
    fn encode_and_decode_round_trip() {
        let s = "a b/c?d=e&f é";
        assert_eq!(dec(&enc(s)), s);
        assert_eq!(enc("a b"), "a%20b");
        assert_eq!(dec("100%"), "100%");
        assert_eq!(dec("%zz%4"), "%zz%4");
    }

    #[test]
    fn authorize_url_for_plain_sign_in_has_no_prompt() {
        let u = authorize_url("pk_1", "CH", "ST", &SignInOpts::default());
        assert!(u.starts_with("https://www.tone3000.com/api/v1/oauth/authorize?client_id=pk_1&"));
        assert!(u.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A47615%2Fcallback"));
        assert!(u.contains("code_challenge=CH&code_challenge_method=S256&state=ST"));
        assert!(!u.contains("prompt="));
    }

    #[test]
    fn authorize_url_for_select_filters_and_drops_bad_values() {
        let o = SignInOpts {
            select: true,
            format: Some("nam".into()),
            gears: Some("amp_amp-cab".into()),
            architecture: Some("1".into()),
        };
        let u = authorize_url("pk", "C", "S", &o);
        assert!(
            u.contains("prompt=select_tone")
                && u.contains("preview=true")
                && u.contains("format=nam")
                && u.contains("gears=amp_amp-cab")
                && u.contains("architecture=1")
        );
        let bad = SignInOpts {
            select: true,
            format: Some("proteus".into()),
            gears: Some("amp&evil=1".into()),
            architecture: Some("9".into()),
        };
        let u = authorize_url("pk", "C", "S", &bad);
        assert!(
            !u.contains("format=")
                && !u.contains("gears=")
                && !u.contains("architecture=")
                && !u.contains("evil")
        );
    }

    #[test]
    fn callback_needs_the_right_path_and_state() {
        let cb = parse_callback(
            "GET /callback?code=abc%3D&state=S1&tone_id=42 HTTP/1.1",
            "S1",
        )
        .unwrap();
        assert_eq!(
            cb,
            Callback {
                code: Some("abc=".into()),
                tone_id: Some(42),
                canceled: false,
                error: None
            }
        );
        assert!(parse_callback("GET /callback?code=abc&state=OTHER HTTP/1.1", "S1").is_none());
        assert!(parse_callback("GET /callback?code=abc HTTP/1.1", "S1").is_none());
        assert!(parse_callback("GET /favicon.ico HTTP/1.1", "S1").is_none());
        assert!(parse_callback("POST /callback?state=S1 HTTP/1.1", "S1").is_none());
        let c = parse_callback("GET /callback?state=S1&canceled=true HTTP/1.1", "S1").unwrap();
        assert!(c.canceled && c.code.is_none());
        let e =
            parse_callback("GET /callback?state=S1&error=access_denied HTTP/1.1", "S1").unwrap();
        assert_eq!(e.error.as_deref(), Some("access_denied"));
    }

    #[test]
    fn file_names_cannot_escape() {
        let evil = sanitize("../../etc/passwd");
        assert!(
            !evil.contains(['/', '\\']) && !evil.starts_with('.'),
            "{evil}"
        );
        assert_eq!(origin("https://a.b:8/x/y"), "https://a.b:8");
        assert_eq!(origin("http://127.0.0.1:5/api/v1"), "http://127.0.0.1:5");
        assert!(!sanitize("a/b\\c:d*e").contains(['/', '\\', ':', '*']));
        assert_eq!(sanitize("   "), "tone");
        assert_eq!(sanitize(".hidden"), "hidden");
        assert_eq!(sanitize(&"x".repeat(200)).len(), 80);
        assert_eq!(
            sanitize("Plexi 'Super Lead' (1959) [Hi]"),
            "Plexi 'Super Lead' (1959) [Hi]"
        );
    }

    #[test]
    fn library_ids_are_confined() {
        let lib = Path::new("/lib");
        assert_eq!(
            library_path(lib, "models/a [1].nam"),
            Some(PathBuf::from("/lib/models/a [1].nam"))
        );
        assert_eq!(
            library_path(lib, "irs/a.WAV"),
            Some(PathBuf::from("/lib/irs/a.WAV"))
        );
        for bad in [
            "models/../x.nam",
            "models/a/b.nam",
            "models\\a.nam",
            "other/a.nam",
            "models/a.wav",
            "models/.nam",
            "irs/a.nam",
            "a.nam",
            "models/",
            "models/.hidden.nam",
        ] {
            assert_eq!(library_path(lib, bad), None, "{bad}");
        }
    }

    #[test]
    fn only_library_irs_can_be_read_for_upload() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = tmp.path();
        std::fs::create_dir_all(lib.join("irs")).unwrap();
        std::fs::create_dir_all(lib.join("models")).unwrap();
        std::fs::write(lib.join("irs/a.wav"), b"RIFF").unwrap();
        std::fs::write(lib.join("models/m.nam"), b"{}").unwrap();
        assert_eq!(read_library_ir(lib, "irs/a.wav").unwrap(), b"RIFF");
        for bad in [
            "models/m.nam",
            "irs/../models/m.nam",
            "irs/missing.wav",
            "/etc/passwd",
            "irs/a.nam",
            "a.wav",
        ] {
            assert!(read_library_ir(lib, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_tone3000_pages_open() {
        assert!(is_tone3000_page("https://www.tone3000.com/tones/7"));
        assert!(is_tone3000_page("https://tone3000.com"));
        for bad in [
            "http://www.tone3000.com/",
            "https://tone3000.com.evil.io/",
            "https://evil.io/https://tone3000.com/",
            "file:///etc/passwd",
            "https://www.tone3000.com/a b",
            "javascript:alert(1)",
        ] {
            assert!(!is_tone3000_page(bad), "{bad}");
        }
    }

    #[test]
    fn content_sniffing() {
        assert!(looks_like("nam", b"  {\"version\":\"0.5\"}"));
        assert!(!looks_like("nam", b"<html>"));
        assert!(looks_like("wav", b"RIFF\x24\0\0\0WAVEfmt "));
        assert!(!looks_like("wav", b"RIFF"));
        assert!(!looks_like("wav", b"{\"a\":1}"));
        assert_eq!(kind_of("nam"), Some(("models", "nam")));
        assert_eq!(kind_of("ir"), Some(("irs", "wav")));
        assert_eq!(kind_of("aida-x"), None);
    }

    #[test]
    fn listing_pairs_files_with_their_sources() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("library");
        std::fs::create_dir_all(dir.join("models")).unwrap();
        std::fs::create_dir_all(dir.join("irs")).unwrap();
        std::fs::write(dir.join("models/b.nam"), b"{}").unwrap();
        std::fs::write(
            dir.join("models/b.nam.json"),
            br#"{"title":"B","creator":"me"}"#,
        )
        .unwrap();
        std::fs::write(dir.join("models/a.nam"), b"{}").unwrap();
        std::fs::write(dir.join("models/notes.txt"), b"x").unwrap();
        std::fs::write(dir.join("irs/c.wav"), b"RIFF").unwrap();
        let l = list_library(&dir);
        let ids: Vec<_> = l.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids, ["irs/c.wav", "models/a.nam", "models/b.nam"]);
        assert!(l[1].meta.is_none());
        assert_eq!(l[2].meta.as_ref().unwrap()["creator"], "me");
    }

    /// A tiny stand-in for tone3000.com on loopback: serves a tone, its models and a model file.
    fn stub(nam: &'static [u8]) -> (String, std::thread::JoinHandle<()>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        let b2 = base.clone();
        let h = std::thread::spawn(move || {
            for _ in 0..3 {
                let (mut s, _) = l.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let line = req.lines().next().unwrap().to_string();
                assert!(
                    req.to_ascii_lowercase()
                        .contains("authorization: bearer tok"),
                    "{line}"
                );
                let (ctype, body): (&str, Vec<u8>) = if line.starts_with("GET /api/v1/tones/7 ") {
                    ("application/json", br#"{"id":7,"title":"Plexi ../Lead","format":"nam","gear":"amp","license":"cc-by","url":"https://x/t/7","user":{"username":"zed","display_name":null,"url":"https://x/u"}}"#.to_vec())
                } else if line.starts_with("GET /api/v1/models?tone_id=7") {
                    (
                        "application/json",
                        format!(r#"{{"data":[{{"id":9,"name":"Hi","size":"standard","architecture":"1","model_url":"{b2}/files/9.nam"}}],"page":1,"total_pages":1}}"#).into_bytes(),
                    )
                } else if line.starts_with("GET /files/9.nam ") {
                    ("application/octet-stream", nam.to_vec())
                } else {
                    panic!("unexpected request {line}");
                };
                let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = s.write_all(&body);
            }
        });
        (format!("{base}/api/v1"), h)
    }

    #[test]
    fn download_saves_file_and_credits_the_creator() {
        let (api, h) = stub(b"{\"version\":\"0.5.4\",\"weights\":[]}");
        let tmp = tempfile::tempdir().unwrap();
        let lib = tmp.path().join("library");
        let item = save_model(&Http::new(&api), "tok", &lib, 7, 9).unwrap();
        h.join().unwrap();
        assert_eq!(item.id, "models/Plexi .._Lead - Hi [9].nam");
        assert!(lib.join(&item.id).exists());
        let m = item.meta.unwrap();
        assert_eq!(
            (
                m["creator"].as_str(),
                m["license"].as_str(),
                m["architecture"].as_str()
            ),
            (Some("zed"), Some("cc-by"), Some("1"))
        );
        assert!(lib.join(format!("{}.json", item.id)).exists());
        assert_eq!(list_library(&lib).len(), 1);
    }

    #[test]
    fn download_refuses_html_posing_as_a_model() {
        let (api, h) = stub(b"<html>sign in</html>");
        let tmp = tempfile::tempdir().unwrap();
        let lib = tmp.path().join("library");
        let e = save_model(&Http::new(&api), "tok", &lib, 7, 9)
            .err()
            .unwrap();
        h.join().unwrap();
        assert!(e.contains("not a .nam file"), "{e}");
        assert!(list_library(&lib).is_empty());
    }

    #[test]
    fn redirect_listener_ignores_strays_and_returns_the_real_callback() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let t = std::thread::spawn(move || {
            for target in [
                "/favicon.ico",
                "/callback?code=x&state=WRONG",
                "/callback?code=good&state=S&tone_id=5",
            ] {
                let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(c, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
                let mut out = String::new();
                let _ = c.read_to_string(&mut out);
                if target.ends_with("tone_id=5") {
                    assert!(out.contains("200 OK") && out.contains("signed in to TONE3000"));
                } else {
                    assert!(out.contains("404"));
                }
            }
        });
        let cb =
            wait_for_callback(&l, "S", &AtomicBool::new(false), Duration::from_secs(10)).unwrap();
        t.join().unwrap();
        assert_eq!((cb.code.as_deref(), cb.tone_id), (Some("good"), Some(5)));
    }

    #[test]
    fn redirect_listener_can_be_cancelled_and_times_out() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        assert!(
            wait_for_callback(&l, "S", &AtomicBool::new(true), Duration::from_secs(5))
                .unwrap_err()
                .contains("cancelled")
        );
        assert!(
            wait_for_callback(&l, "S", &AtomicBool::new(false), Duration::from_millis(100))
                .unwrap_err()
                .contains("timed out")
        );
    }

    // ---- more coverage: a scripted stand-in for tone3000.com, sessions on disk, sign-in completion ----

    type Reply = (u16, &'static str, String);

    /// Serves `n` requests on loopback, answering each with `f(request head)`; returns the API base and the
    /// request lines it saw.
    fn serve(
        n: usize,
        f: impl Fn(&str) -> Reply + Send + 'static,
    ) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        let h = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for _ in 0..n {
                let (mut s, _) = l.accept().unwrap();
                let mut buf = [0u8; 8192];
                let mut got = 0;
                // read the head, and the small form body when there is one
                loop {
                    let k = s.read(&mut buf[got..]).unwrap();
                    got += k;
                    let text = String::from_utf8_lossy(&buf[..got]).to_string();
                    if k == 0
                        || text.contains("\r\n\r\n") && !text.starts_with("POST")
                        || text.starts_with("POST")
                            && text.split("\r\n\r\n").nth(1).is_some_and(|b| !b.is_empty())
                    {
                        break;
                    }
                }
                let req = String::from_utf8_lossy(&buf[..got]).to_string();
                let (status, ctype, body) = f(&req);
                seen.push(req.lines().next().unwrap_or("").to_string());
                let _ = write!(s, "HTTP/1.1 {status} X\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
            seen
        });
        (format!("{base}/api/v1"), h)
    }

    fn json_reply(status: u16, body: &str) -> Reply {
        (status, "application/json", body.to_string())
    }

    fn session(expires_at: u64, refresh: &str) -> Session {
        Session {
            access_token: "old-token".into(),
            refresh_token: refresh.into(),
            expires_at,
            user: json!({"username": "zed"}),
        }
    }

    #[test]
    fn the_client_id_comes_from_the_run_time_value_first_and_blank_means_none() {
        assert_eq!(
            pick_client_id(Some(" run ".into()), Some("built")).as_deref(),
            Some("run")
        );
        assert_eq!(
            pick_client_id(None, Some("built")).as_deref(),
            Some("built")
        );
        assert_eq!(pick_client_id(Some("  ".into()), Some("built")), None);
        assert_eq!(pick_client_id(None, None), None);
        let _ = client_id(); // reads the environment; whatever it holds, it never panics
    }

    #[test]
    fn token_exchange_reads_a_session_or_explains_the_failure() {
        let (api, h) = serve(5, |req| {
            let form = req.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
            if form.contains("code=ok") {
                json_reply(
                    200,
                    r#"{"access_token":"a","refresh_token":"r","expires_in":100}"#,
                )
            } else if form.contains("code=bare") {
                json_reply(200, r#"{"access_token":"a"}"#)
            } else if form.contains("code=noaccess") {
                json_reply(200, r#"{}"#)
            } else if form.contains("code=grant") {
                json_reply(400, r#"{"error":"invalid_grant"}"#)
            } else {
                json_reply(500, "not json")
            }
        });
        let http = Http::new(&api);
        let s = http.token(&[("code", "ok")]).unwrap();
        assert_eq!(
            (s.access_token.as_str(), s.refresh_token.as_str()),
            ("a", "r")
        );
        assert!(s.expires_at >= now() + 90 && s.expires_at <= now() + 110);
        let s = http.token(&[("code", "bare")]).unwrap();
        assert!(s.refresh_token.is_empty() && s.expires_at >= now() + 3500);
        assert!(http
            .token(&[("code", "noaccess")])
            .err()
            .unwrap()
            .contains("no access token"));
        assert_eq!(
            http.token(&[("code", "grant")]).err().unwrap(),
            "invalid_grant"
        );
        assert_eq!(
            http.token(&[("code", "other")]).err().unwrap(),
            "TONE3000 returned HTTP 500"
        );
        h.join().unwrap();
        // nothing listening
        let dead = Http::new("http://127.0.0.1:1/api/v1/");
        assert!(dead.token(&[]).err().unwrap().contains("Could not reach"));
        assert!(dead
            .get("t", "/x")
            .err()
            .unwrap()
            .contains("Could not reach"));
        assert!(dead
            .download("t", "http://127.0.0.1:1/f")
            .err()
            .unwrap()
            .contains("Download failed"));
    }

    #[test]
    fn get_turns_each_status_into_a_sentence() {
        let (api, h) = serve(6, |req| {
            let line = req.lines().next().unwrap();
            let code = line
                .split_whitespace()
                .nth(1)
                .unwrap()
                .rsplit('/')
                .next()
                .unwrap();
            match code {
                "200" => json_reply(200, r#"{"ok":true}"#),
                "401" => json_reply(401, "{}"),
                "404" => json_reply(404, "{}"),
                "429" => json_reply(429, "{}"),
                "msg" => json_reply(422, r#"{"message":"bad input"}"#),
                _ => json_reply(503, "{}"),
            }
        });
        let http = Http::new(&api);
        assert_eq!(http.get("t", "/200").unwrap()["ok"], true);
        assert!(http
            .get("t", "/401")
            .err()
            .unwrap()
            .contains("Sign in again"));
        assert!(http
            .get("t", "/404")
            .err()
            .unwrap()
            .contains("private or deleted"));
        assert!(http
            .get("t", "/429")
            .err()
            .unwrap()
            .contains("rate limiting"));
        assert_eq!(
            http.get("t", "/msg").err().unwrap(),
            "TONE3000 said: bad input"
        );
        assert_eq!(
            http.get("t", "/x").err().unwrap(),
            "TONE3000 returned HTTP 503"
        );
        h.join().unwrap();
        assert_eq!(
            Http::error_text(400, &json!({"error_description": "d", "error": "e"})),
            "TONE3000 said: d"
        );
        assert_eq!(
            Http::error_text(400, &json!({"error": "e"})),
            "TONE3000 said: e"
        );
    }

    #[test]
    fn models_are_collected_across_pages() {
        let (api, h) = serve(2, |req| {
            if req.contains("page=1&") {
                json_reply(200, r#"{"data":[{"id":1}],"total_pages":2}"#)
            } else {
                json_reply(200, r#"{"data":[{"id":2}],"total_pages":2}"#)
            }
        });
        let m = Http::new(&api).models("t", 5).unwrap();
        h.join().unwrap();
        assert_eq!(m.len(), 2);
    }

    #[test]
    fn downloads_are_https_or_the_loopback_stand_in_and_size_and_status_are_checked() {
        let http = Http::new("https://www.tone3000.com/api/v1");
        assert!(http
            .download("t", "http://evil.example/f")
            .err()
            .unwrap()
            .contains("not https"));
        // a link on another host over https does not get the bearer token (the request just fails to connect here)
        let (api, h) = serve(2, |req| {
            assert!(req.to_ascii_lowercase().contains("authorization: bearer t"));
            if req.starts_with("GET /api/v1/missing") {
                json_reply(404, "")
            } else {
                (200, "application/octet-stream", "data".into())
            }
        });
        let http = Http::new(&api);
        let base = api.trim_end_matches("/api/v1");
        assert_eq!(http.download("t", &format!("{base}/f")).unwrap(), b"data");
        assert!(http
            .download("t", &format!("{base}/api/v1/missing"))
            .err()
            .unwrap()
            .contains("HTTP 404"));
        h.join().unwrap();
    }

    #[test]
    fn save_model_explains_each_way_a_download_can_fail() {
        let tmp = tempfile::tempdir().unwrap();
        // a tone in a format the pedal cannot use
        let (api, h) = serve(1, |_| json_reply(200, r#"{"title":"T","format":"aidax"}"#));
        let e = save_model(&Http::new(&api), "t", tmp.path(), 1, 2)
            .err()
            .unwrap();
        h.join().unwrap();
        assert!(e.contains("only NAM models and IRs"), "{e}");
        // the model is not in the tone
        let (api, h) = serve(2, |req| {
            if req.contains("/tones/1") {
                json_reply(200, r#"{"title":"T","format":"nam"}"#)
            } else {
                json_reply(200, r#"{"data":[{"id":3}],"total_pages":1}"#)
            }
        });
        let e = save_model(&Http::new(&api), "t", tmp.path(), 1, 2)
            .err()
            .unwrap();
        h.join().unwrap();
        assert!(e.contains("not part of this tone"), "{e}");
        // no download link
        let (api, h) = serve(2, |req| {
            if req.contains("/tones/1") {
                json_reply(200, r#"{"title":"T","format":"nam"}"#)
            } else {
                json_reply(200, r#"{"data":[{"id":2}]}"#)
            }
        });
        let e = save_model(&Http::new(&api), "t", tmp.path(), 1, 2)
            .err()
            .unwrap();
        h.join().unwrap();
        assert!(e.contains("no download link"), "{e}");
    }

    #[test]
    fn save_model_names_a_model_after_the_tone_when_it_has_no_own_name() {
        let tmp = tempfile::tempdir().unwrap();
        let (api, h) = serve(3, |req| {
            if req.contains("/tones/1") {
                json_reply(
                    200,
                    r#"{"title":"Solo","format":"ir","user":{"display_name":"Zed"}}"#,
                )
            } else if req.contains("/models?") {
                let base = req
                    .lines()
                    .find(|l| l.to_ascii_lowercase().starts_with("host:"))
                    .unwrap();
                let host = base.split_once(':').unwrap().1.trim();
                json_reply(
                    200,
                    &format!(
                        r#"{{"data":[{{"id":2,"name":"Solo","model_url":"http://{host}/f.wav"}}],"total_pages":1}}"#
                    ),
                )
            } else {
                (200, "audio/wav", "RIFFxxxxWAVEdata".into())
            }
        });
        let item = save_model(&Http::new(&api), "t", tmp.path(), 1, 2).unwrap();
        h.join().unwrap();
        assert_eq!(item.id, "irs/Solo [2].wav");
        assert_eq!(item.meta.unwrap()["creator"], "Zed");
    }

    #[test]
    fn a_session_is_saved_owner_only_loaded_once_and_removed_on_sign_out() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("tone3000");
        let st = Tone3000State::default();
        // nothing stored yet
        let s = status_in(&dir, &st, true).unwrap();
        assert!(s.configured && !s.signed_in && s.user.is_null());
        assert!(s.library_dir.ends_with("library"));
        sign_out_in(&dir, &st).unwrap(); // nothing to remove is fine

        let stored = session(now() + 1000, "r");
        save_session(&dir, &stored).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(session_path(&dir))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o077, 0, "tokens are owner-only");
        }
        let st = Tone3000State::default();
        let s = status_in(&dir, &st, false).unwrap();
        assert!(!s.configured && s.signed_in);
        assert_eq!(s.user["username"], "zed");
        // loaded once: a change on disk is not read again
        std::fs::remove_file(session_path(&dir)).unwrap();
        assert!(status_in(&dir, &st, false).unwrap().signed_in);
        save_session(&dir, &stored).unwrap();
        sign_out_in(&dir, &st).unwrap();
        assert!(!session_path(&dir).exists());
        assert!(!status_in(&dir, &st, false).unwrap().signed_in);
        // a session file that is not JSON counts as signed out
        std::fs::write(session_path(&dir), b"nope").unwrap();
        assert!(
            !status_in(&dir, &Tone3000State::default(), false)
                .unwrap()
                .signed_in
        );
        // a folder where the file should be cannot be removed
        std::fs::remove_file(session_path(&dir)).unwrap();
        std::fs::create_dir(session_path(&dir)).unwrap();
        assert!(sign_out_in(&dir, &st).is_err());
        assert!(save_session(&dir, &stored).is_err());
    }

    #[test]
    fn a_fresh_token_is_reused_and_an_old_one_is_refreshed_or_dropped() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().to_path_buf();
        let http = Http::new("http://127.0.0.1:1/api/v1");
        let st = Tone3000State::default();
        assert!(fresh_token_in(&dir, &st, &http, None)
            .err()
            .unwrap()
            .contains("Sign in to TONE3000 first"));

        save_session(&dir, &session(now() + 3600, "r")).unwrap();
        let st = Tone3000State::default();
        assert_eq!(fresh_token_in(&dir, &st, &http, None).unwrap(), "old-token");

        // about to expire, and this build has no key
        save_session(&dir, &session(now() + 10, "r")).unwrap();
        let st = Tone3000State::default();
        assert!(fresh_token_in(&dir, &st, &http, None)
            .err()
            .unwrap()
            .contains("no TONE3000 key"));

        // refresh works; a reply with no refresh token keeps the old one and the profile
        let (api, h) = serve(1, |req| {
            assert!(req.contains("grant_type=refresh_token") && req.contains("refresh_token=r"));
            json_reply(200, r#"{"access_token":"new-token","expires_in":3600}"#)
        });
        let st = Tone3000State::default();
        let t = fresh_token_in(&dir, &st, &Http::new(&api), Some("cid".into())).unwrap();
        h.join().unwrap();
        assert_eq!(t, "new-token");
        let saved: Session =
            serde_json::from_slice(&std::fs::read(session_path(&dir)).unwrap()).unwrap();
        assert_eq!(
            (
                saved.refresh_token.as_str(),
                saved.user["username"].as_str()
            ),
            ("r", Some("zed"))
        );

        // a refresh the server refuses ends the session
        save_session(&dir, &session(now() + 10, "r")).unwrap();
        let (api, h) = serve(1, |_| json_reply(400, r#"{"error":"invalid_grant"}"#));
        let st = Tone3000State::default();
        let e = fresh_token_in(&dir, &st, &Http::new(&api), Some("cid".into()))
            .err()
            .unwrap();
        h.join().unwrap();
        assert!(e.contains("expired"), "{e}");
        assert!(!session_path(&dir).exists());

        // any other failure is passed on and the session stays
        save_session(&dir, &session(now() + 10, "r")).unwrap();
        let (api, h) = serve(1, |_| json_reply(500, "{}"));
        let st = Tone3000State::default();
        let e = fresh_token_in(&dir, &st, &Http::new(&api), Some("cid".into()))
            .err()
            .unwrap();
        h.join().unwrap();
        assert!(e.contains("HTTP 500"), "{e}");
        assert!(session_path(&dir).exists());
    }

    #[test]
    fn finishing_a_sign_in_stores_the_session_and_can_return_the_picked_tone() {
        let tmp = tempfile::tempdir().unwrap();
        let st = Tone3000State::default();
        let http = Http::new("http://127.0.0.1:1/api/v1");
        let opts = SignInOpts::default();
        let cb = |code: Option<&str>, error: Option<&str>| Callback {
            code: code.map(Into::into),
            error: error.map(Into::into),
            ..Default::default()
        };
        let e = finish_sign_in(
            &http,
            "c",
            cb(None, Some("access_denied")),
            "v",
            &opts,
            tmp.path(),
            &st,
        );
        assert_eq!(e.err().unwrap(), "You declined the sign-in.");
        let e = finish_sign_in(
            &http,
            "c",
            cb(None, Some("boom")),
            "v",
            &opts,
            tmp.path(),
            &st,
        );
        assert!(e.err().unwrap().contains("(boom)"));
        // the window was closed before signing in
        assert!(
            finish_sign_in(&http, "c", cb(None, None), "v", &opts, tmp.path(), &st)
                .unwrap()
                .is_none()
        );

        let script = |req: &str| -> Reply {
            if req.starts_with("POST /api/v1/oauth/token") {
                assert!(
                    req.contains("code_verifier=v")
                        && req.contains("grant_type=authorization_code")
                );
                json_reply(
                    200,
                    r#"{"access_token":"tok","refresh_token":"r","expires_in":3600}"#,
                )
            } else if req.starts_with("GET /api/v1/user") {
                json_reply(
                    200,
                    r#"{"username":"zed","display_name":"Zed","avatar_url":"a","url":"u","email":"secret"}"#,
                )
            } else if req.starts_with("GET /api/v1/tones/5") {
                json_reply(200, r#"{"id":5,"title":"T"}"#)
            } else if req.starts_with("GET /api/v1/models") {
                json_reply(200, r#"{"data":[{"id":1}],"total_pages":1}"#)
            } else {
                panic!("unexpected {req}")
            }
        };
        // plain sign-in: token + profile, no tone
        let (api, h) = serve(2, script);
        let r = finish_sign_in(
            &Http::new(&api),
            "c",
            cb(Some("code"), None),
            "v",
            &opts,
            tmp.path(),
            &st,
        )
        .unwrap();
        h.join().unwrap();
        assert!(r.is_none());
        assert!(st
            .session
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .user
            .get("email")
            .is_none());
        assert!(session_path(tmp.path()).exists());
        // tone pick
        let (api, h) = serve(4, script);
        let pick = SignInOpts {
            select: true,
            ..Default::default()
        };
        let mut c = cb(Some("code"), None);
        c.tone_id = Some(5);
        let r = finish_sign_in(&Http::new(&api), "c", c, "v", &pick, tmp.path(), &st)
            .unwrap()
            .unwrap();
        h.join().unwrap();
        assert_eq!((r.tone["title"].as_str(), r.models.len()), (Some("T"), 1));
    }

    #[test]
    fn tone_list_requests_are_built_per_tab() {
        let none = None;
        assert_eq!(
            tones_request("favorites", " ", &none, 0).unwrap(),
            "/tones/favorited?page=1&page_size=24"
        );
        assert!(tones_request("created", "", &none, 5000)
            .unwrap()
            .contains("page=1000"));
        assert!(tones_request("downloaded", "", &none, 2)
            .unwrap()
            .starts_with("/tones/downloaded"));
        assert_eq!(
            tones_request("search", " big amp ", &Some("ir".into()), 1).unwrap(),
            "/tones/search?page=1&page_size=24&query=big%20amp&format=ir"
        );
        assert!(!tones_request("favorites", "x", &Some("ir".into()), 1)
            .unwrap()
            .contains("format"));
        assert!(!tones_request("search", "x", &Some("mp3".into()), 1)
            .unwrap()
            .contains("format"));
        assert!(tones_request("nope", "", &none, 1).is_err());
    }

    #[test]
    fn library_files_are_deleted_with_their_source_and_only_inside_the_library() {
        let tmp = tempfile::tempdir().unwrap();
        let models = tmp.path().join("models");
        std::fs::create_dir_all(&models).unwrap();
        std::fs::write(models.join("a.nam"), b"{}").unwrap();
        std::fs::write(models.join("a.nam.json"), b"{}").unwrap();
        library_delete_in(tmp.path(), "models/a.nam").unwrap();
        assert!(!models.join("a.nam").exists() && !models.join("a.nam.json").exists());
        assert!(library_delete_in(tmp.path(), "models/a.nam").is_err()); // already gone
        assert_eq!(
            library_delete_in(tmp.path(), "../x/a.nam").err().unwrap(),
            "Not a library file."
        );
    }

    #[test]
    fn only_tone3000_pages_open_and_the_rest_is_refused_before_any_browser_starts() {
        assert!(tone3000_open_url("https://evil.example/".into()).is_err());
        assert!(tone3000_open_url("https://www.tone3000.com/a b".into()).is_err());
        assert!(sanitize("").eq("tone") && sanitize("...").eq("tone"));
        assert_eq!(origin("no-scheme/path"), "no-scheme");
    }

    #[test]
    fn odd_callbacks_and_escapes() {
        let cb = parse_callback(
            "GET /callback?state=S&canceled=true&tone_id=x&junk HTTP/1.1",
            "S",
        )
        .unwrap();
        assert!(cb.canceled && cb.tone_id.is_none() && cb.code.is_none());
        assert!(parse_callback("POST /callback?state=S HTTP/1.1", "S").is_none());
        assert!(parse_callback("", "S").is_none());
        assert!(parse_callback("GET", "S").is_none());
        assert_eq!(dec("100%"), "100%");
        assert_eq!(dec("%zz1"), "%zz1");
        assert_eq!(dec("a+b%2Fc"), "a b/c");
        // an error redirect answers with the failure page
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let t = std::thread::spawn(move || {
            let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(
                c,
                "GET /callback?error=access_denied&state=S HTTP/1.1\r\n\r\n"
            )
            .unwrap();
            let mut out = String::new();
            let _ = c.read_to_string(&mut out);
            out
        });
        let cb =
            wait_for_callback(&l, "S", &AtomicBool::new(false), Duration::from_secs(10)).unwrap();
        assert!(t.join().unwrap().contains("did not sign you in"));
        assert_eq!(cb.error.as_deref(), Some("access_denied"));
    }
}
