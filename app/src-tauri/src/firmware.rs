//! Firmware check: read the vendor's product page and say whether the pedal's firmware is the newest listed.
//! Read-only and needs no pedal connection (the version comes from the UI). It never downloads firmware and never
//! writes to the pedal; the result carries the vendor's own download link for the user to open.

use serde::Serialize;
use std::time::Duration;
use stomp_core::firmware::{self, Model, Outcome};

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum FirmwareCheck {
    UpToDate {
        latest: String,
    },
    Newer {
        latest: String,
        url: String,
    },
    Ahead {
        latest: String,
    },
    /// The page could not be read as a list of versions, or the pedal's version is not `x.y.z`.
    Unknown,
}

fn fetch(url: &str) -> Result<String, String> {
    let cfg = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .build();
    let agent: ureq::Agent = cfg.into();
    agent
        .get(url)
        .header("User-Agent", "stompstation-control firmware check")
        .call()
        .map_err(|e| format!("Could not reach the vendor's firmware page: {e}"))?
        .body_mut()
        .read_to_string()
        .map_err(|e| format!("Could not read the vendor's firmware page: {e}"))
}

pub fn check_html(current: &str, html: &str, model: Model) -> FirmwareCheck {
    let releases = firmware::parse_releases_for(html, model);
    let latest = releases
        .iter()
        .filter(|r| !r.pre_release)
        .map(|r| r.version.to_string())
        .next()
        .unwrap_or_default();
    match firmware::compare(current, &releases) {
        Outcome::UpToDate => FirmwareCheck::UpToDate { latest },
        Outcome::Newer(r) => FirmwareCheck::Newer {
            latest: r.version.to_string(),
            url: r.url,
        },
        Outcome::Ahead => FirmwareCheck::Ahead { latest },
        Outcome::Unknown => FirmwareCheck::Unknown,
    }
}

fn model_of(core: Option<bool>) -> Model {
    if core == Some(true) {
        Model::Core
    } else {
        Model::Pro
    }
}

/// `current` is the version the connected pedal reports (Settings > About shows the same text).
#[tauri::command]
pub async fn firmware_check(current: String, core: Option<bool>) -> Result<FirmwareCheck, String> {
    let model = model_of(core);
    let html = tauri::async_runtime::spawn_blocking(move || fetch(model.page_url()))
        .await
        .map_err(|e| e.to_string())??;
    Ok(check_html(&current, &html, model))
}

/// Open the vendor's firmware page in the system browser (the webview does not follow external links).
/// Takes no URL: only the vendor's PRO or Core page is ever opened.
#[tauri::command]
pub fn firmware_open_page(core: Option<bool>) -> Result<(), String> {
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    return open::that(model_of(core).page_url()).map_err(|e| e.to_string());
    #[cfg(any(target_os = "ios", target_os = "android"))]
    Err("Not available on this device.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    const PAGE: &str = r#"<p><strong>Version 2.5.3</strong> <a href="https://sonulab.com/wp-content/uploads/2026/11/s_pro_2_5_3.zip">download</a></p>
<p><strong>Version 2.0.10</strong> <a href="https://sonulab.com/wp-content/uploads/2026/09/s_pro_2_0_10.zip">download</a></p>"#;

    #[test]
    fn reports_the_state() {
        assert_eq!(
            check_html("2.2.4", PAGE, Model::Pro),
            FirmwareCheck::Newer {
                latest: "2.5.3".into(),
                url: "https://sonulab.com/wp-content/uploads/2026/11/s_pro_2_5_3.zip".into()
            }
        );
        assert_eq!(
            check_html("2.5.3", PAGE, Model::Pro),
            FirmwareCheck::UpToDate {
                latest: "2.5.3".into()
            }
        );
        assert_eq!(
            check_html("3.0.0", PAGE, Model::Pro),
            FirmwareCheck::Ahead {
                latest: "2.5.3".into()
            }
        );
        assert_eq!(
            check_html("2.5.3", "<html></html>", Model::Pro),
            FirmwareCheck::Unknown
        );
    }
}
