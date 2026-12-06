//! Diagnostics commands: switch the opt-in log (see `stomp_core::diag`) on or off and hand it to the UI to
//! copy or save. Off by default; `STOMPSTATION_DIAG=1` turns it on from launch.

use super::*;
use stomp_core::diag;

/// What the report says about the app and where it runs. No device details.
pub(crate) fn report_header() -> String {
    format!(
        "StompStation Control {} ({}, {} {})\nbluetooth scan on open: {}",
        env!("CARGO_PKG_VERSION"),
        if cfg!(debug_assertions) {
            "debug"
        } else {
            "release"
        },
        std::env::consts::OS,
        std::env::consts::ARCH,
        bluetooth_default(),
    )
}

/// Turn diagnostics on at launch when `STOMPSTATION_DIAG=1`.
pub(crate) fn init_from_env(value: Option<&str>) {
    if value == Some("1") {
        diag::set_enabled(true);
    }
}

#[tauri::command]
pub fn diagnostics_set(on: bool) {
    diag::set_enabled(on);
    if on {
        diag::log("app", report_header().replace('\n', "; "));
    }
}

#[tauri::command]
pub fn diagnostics_enabled() -> bool {
    diag::enabled()
}

#[tauri::command]
pub fn diagnostics_report() -> String {
    diag::report(&report_header())
}

#[tauri::command]
pub fn diagnostics_clear() {
    diag::clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_header_names_the_app_and_nothing_about_the_pedal() {
        let h = report_header();
        assert!(h.starts_with("StompStation Control "));
        assert!(h.contains(std::env::consts::OS));
    }

    #[test]
    fn only_one_turns_it_on_from_the_environment() {
        init_from_env(Some("0"));
        init_from_env(None);
        assert!(!diag::enabled());
        init_from_env(Some("1"));
        assert!(diag::enabled());
        diagnostics_clear();
        diag::set_enabled(false);
    }
}

#[cfg(test)]
mod source_tests {
    use crate::discovery::available_sources_for;

    #[test]
    fn mobile_builds_do_not_offer_what_they_cannot_open() {
        assert_eq!(
            available_sources_for(false, false),
            ["usb", "ble", "wifi", "sim"]
        );
        assert_eq!(available_sources_for(true, false), ["ble", "wifi", "sim"]); // iOS
        assert_eq!(available_sources_for(true, true), ["wifi", "sim"]); // Android
    }
}
