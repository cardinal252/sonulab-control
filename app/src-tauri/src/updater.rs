//! Check for updates and install them (desktop only; the iPad and Android apps update through their stores).
//!
//! Updates come from the GitHub release feed named in `tauri.conf.json` and are accepted only if they are signed
//! with the key whose public half is in that file. Nothing is downloaded until the user asks: `update_download` fetches and verifies the package (it needs no pedal) and
//! keeps it in memory; `update_install` installs it (downloading first if that has not happened) and restarts.

use serde::Serialize;

/// What the UI needs to offer an update.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct UpdateInfo {
    pub version: String,
    pub current: String,
    pub notes: Option<String>,
}

#[cfg(desktop)]
pub struct UpdateState(
    pub std::sync::Mutex<Option<tauri_plugin_updater::Update>>,
    /// The package bytes, once downloaded.
    pub std::sync::Mutex<Option<Vec<u8>>>,
);

#[cfg(not(desktop))]
pub struct UpdateState;

impl Default for UpdateState {
    fn default() -> Self {
        #[cfg(desktop)]
        {
            Self(std::sync::Mutex::new(None), std::sync::Mutex::new(None))
        }
        #[cfg(not(desktop))]
        {
            Self
        }
    }
}

/// Ask the release feed whether a newer version exists. `None` means up to date (or not a desktop build).
#[tauri::command]
pub async fn update_check<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, UpdateState>,
) -> Result<Option<UpdateInfo>, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_updater::UpdaterExt;
        let update = app
            .updater()
            .map_err(|e| e.to_string())?
            .check()
            .await
            .map_err(|e| format!("Could not check for updates: {e}"))?;
        let info = update.as_ref().map(|u| UpdateInfo {
            version: u.version.clone(),
            current: u.current_version.clone(),
            notes: u.body.clone(),
        });
        *state.0.lock().map_err(|e| e.to_string())? = update;
        // a newer check supersedes anything downloaded for an earlier one
        *state.1.lock().map_err(|e| e.to_string())? = None;
        Ok(info)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        Ok(None)
    }
}

/// Download the update found by `update_check` and keep it ready to install. Does not touch the pedal or restart.
#[tauri::command]
pub async fn update_download(state: tauri::State<'_, UpdateState>) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let update = state
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or("No update is waiting. Check for updates first.")?;
        let bytes = update
            .download(|_, _| {}, || {})
            .await
            .map_err(|e| format!("Download failed: {e}"))?;
        *state.1.lock().map_err(|e| e.to_string())? = Some(bytes);
        Ok(())
    }
    #[cfg(not(desktop))]
    {
        let _ = state;
        Err("Updates come from the app store on this device.".into())
    }
}

/// Install the update found by `update_check` (downloading it first if `update_download` has not run), then restart.
#[tauri::command]
pub async fn update_install<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, UpdateState>,
) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let update = state
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .take()
            .ok_or("No update is waiting. Check for updates first.")?;
        let ready = state.1.lock().map_err(|e| e.to_string())?.take();
        let bytes = match ready {
            Some(b) => b,
            None => update
                .download(|_, _| {}, || {})
                .await
                .map_err(|e| format!("Update failed: {e}"))?,
        };
        update
            .install(bytes)
            .map_err(|e| format!("Update failed: {e}"))?;
        // coverage: restarting the real app after a signed install cannot run in a test.
        app.restart()
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        Err("Updates come from the app store on this device.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::Manager;

    #[test]
    fn update_info_serialises_for_the_ui() {
        let v = serde_json::to_value(UpdateInfo {
            version: "0.8.0".into(),
            current: "0.7.4".into(),
            notes: None,
        })
        .unwrap();
        assert_eq!(v["version"], "0.8.0");
        assert_eq!(v["current"], "0.7.4");
        assert!(v["notes"].is_null());
    }

    use std::io::{Read, Write};
    use std::net::TcpListener;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    /// Serve `routes` (path prefix -> status, body) on loopback until the process ends.
    fn stub(routes: Vec<(&'static str, u16, Vec<u8>)>) -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let path = req.split_whitespace().nth(1).unwrap_or("").to_string();
                let (code, body) = routes
                    .iter()
                    .find(|(p, _, _)| path.starts_with(p))
                    .map(|(_, c, b)| (*c, b.clone()))
                    .unwrap_or((404, vec![]));
                let head = format!(
                    "HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = s.write_all(head.as_bytes());
                let _ = s.write_all(&body);
            }
        });
        port
    }

    /// A mock app with the updater plugin pointed at `endpoint`.
    fn app_with_feed(endpoint: &str) -> tauri::App<MockRuntime> {
        let mut ctx = mock_context(noop_assets());
        ctx.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::json!({
                "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDgxNEZFM0VDNjM3NDQwMUIKUldRYlFIUmo3T05QZ2VDSWNKaVQzb1ZXTFRzcVRMRjRvN244ZXdmRFE1VndIRzhRblYxSmRiTEIK",
                "endpoints": [endpoint],
                "dangerousInsecureTransportProtocol": true,
            }),
        );
        let app = mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(ctx)
            .expect("mock app");
        app.manage(UpdateState::default());
        app
    }

    fn manifest(port: u16, version: &str) -> Vec<u8> {
        let entry = serde_json::json!({"signature": "not-a-real-signature", "url": format!("http://127.0.0.1:{port}/pkg")});
        let mut platforms = serde_json::Map::new();
        for t in [
            "darwin-aarch64",
            "darwin-x86_64",
            "linux-x86_64",
            "linux-aarch64",
            "windows-x86_64",
            "windows-aarch64",
        ] {
            platforms.insert(t.into(), entry.clone());
        }
        serde_json::to_vec(&serde_json::json!({
            "version": version, "notes": "Fixes things", "platforms": platforms
        }))
        .unwrap()
    }

    fn check(app: &tauri::App<MockRuntime>) -> Result<Option<UpdateInfo>, String> {
        let h = app.handle().clone();
        let st = h.state::<UpdateState>();
        tauri::async_runtime::block_on(update_check(h.clone(), st))
    }

    #[test]
    #[cfg(desktop)]
    fn a_feed_with_nothing_newer_means_up_to_date() {
        let port = stub(vec![("/", 204, vec![])]);
        let app = app_with_feed(&format!("http://127.0.0.1:{port}/latest.json"));
        assert_eq!(check(&app).unwrap(), None);
        // and nothing is waiting to install afterwards
        let h = app.handle().clone();
        let st = h.state::<UpdateState>();
        assert!(st.0.lock().unwrap().is_none());
    }

    #[test]
    #[cfg(desktop)]
    fn a_newer_release_is_offered_and_a_bad_package_is_refused_on_install() {
        let port = stub(vec![("/pkg", 200, b"definitely not an installer".to_vec())]);
        // the manifest names the package stub's port, so it is served by a second stub
        let feed = stub(vec![("/latest.json", 200, manifest(port, "99.0.0"))]);
        let app = app_with_feed(&format!("http://127.0.0.1:{feed}/latest.json"));
        let info = check(&app).unwrap().expect("an update");
        assert_eq!(info.version, "99.0.0");
        assert_ne!(info.current, "99.0.0");
        assert_eq!(info.notes.as_deref(), Some("Fixes things"));
        let h = app.handle().clone();
        assert!(h.state::<UpdateState>().0.lock().unwrap().is_some());
        // the downloaded bytes do not verify against the signing key, so nothing is installed
        let st = h.state::<UpdateState>();
        let e = tauri::async_runtime::block_on(update_install(h.clone(), st)).unwrap_err();
        assert!(e.starts_with("Update failed"), "{e}");
        // the pending update was consumed: a second install asks for a new check
        let st = h.state::<UpdateState>();
        let e = tauri::async_runtime::block_on(update_install(h.clone(), st)).unwrap_err();
        assert!(e.contains("Check for updates first"));
    }

    #[test]
    #[cfg(desktop)]
    fn a_bad_package_is_refused_on_download_and_nothing_is_kept() {
        let port = stub(vec![("/pkg", 200, b"definitely not an installer".to_vec())]);
        let feed = stub(vec![("/latest.json", 200, manifest(port, "99.0.0"))]);
        let app = app_with_feed(&format!("http://127.0.0.1:{feed}/latest.json"));
        check(&app).unwrap().expect("an update");
        let h = app.handle().clone();
        let st = h.state::<UpdateState>();
        let e = tauri::async_runtime::block_on(update_download(st)).unwrap_err();
        assert!(e.starts_with("Download failed"), "{e}");
        let st = h.state::<UpdateState>();
        assert!(st.1.lock().unwrap().is_none());
        // the update is still pending, so the user can try again
        assert!(st.0.lock().unwrap().is_some());
    }

    #[test]
    fn download_without_a_check_is_refused() {
        let app = tauri::test::mock_app();
        app.manage(UpdateState::default());
        let handle = app.handle().clone();
        let state = handle.state::<UpdateState>();
        assert!(tauri::async_runtime::block_on(update_download(state)).is_err());
    }

    #[test]
    #[cfg(desktop)]
    fn an_unreachable_or_malformed_feed_is_reported_not_swallowed() {
        let port = stub(vec![("/bad", 200, b"{\"nope\":1}".to_vec())]);
        let app = app_with_feed(&format!("http://127.0.0.1:{port}/bad"));
        let e = check(&app).unwrap_err();
        assert!(e.starts_with("Could not check for updates"), "{e}");
        // a 404 from the feed leaves no release to read
        let app = app_with_feed(&format!("http://127.0.0.1:{port}/missing"));
        assert!(check(&app).is_err());
    }

    #[test]
    fn install_without_a_check_is_refused() {
        let app = tauri::test::mock_app();
        app.manage(UpdateState::default());
        let handle = app.handle().clone();
        let state = handle.state::<UpdateState>();
        let r = tauri::async_runtime::block_on(update_install(handle.clone(), state));
        assert!(r.is_err());
    }
}
