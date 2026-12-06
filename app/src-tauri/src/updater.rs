//! Check for updates and install them (desktop only; the iPad and Android apps update through their stores).
//!
//! Updates come from the GitHub release feed named in `tauri.conf.json` and are accepted only if they are signed
//! with the key whose public half is in that file. Nothing is downloaded until the user asks (`update_install`).

use serde::Serialize;

/// What the UI needs to offer an update.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct UpdateInfo {
    pub version: String,
    pub current: String,
    pub notes: Option<String>,
}

#[cfg(desktop)]
pub struct UpdateState(pub std::sync::Mutex<Option<tauri_plugin_updater::Update>>);

#[cfg(not(desktop))]
pub struct UpdateState;

impl Default for UpdateState {
    fn default() -> Self {
        #[cfg(desktop)]
        {
            Self(std::sync::Mutex::new(None))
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
        Ok(info)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        Ok(None)
    }
}

/// Download and install the update found by `update_check`, then restart into it.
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
        update
            .download_and_install(|_, _| {}, || {})
            .await
            .map_err(|e| format!("Update failed: {e}"))?;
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
