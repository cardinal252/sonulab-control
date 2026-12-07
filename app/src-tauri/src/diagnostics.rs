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

    /// The log is process-wide, so tests that switch it must not overlap.
    static LOG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn the_header_names_the_app_and_nothing_about_the_pedal() {
        let h = report_header();
        assert!(h.starts_with("StompStation Control "));
        assert!(h.contains(std::env::consts::OS));
    }

    #[test]
    fn only_one_turns_it_on_from_the_environment() {
        let _g = LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        init_from_env(Some("0"));
        init_from_env(None);
        assert!(!diag::enabled());
        init_from_env(Some("1"));
        assert!(diag::enabled());
        diagnostics_clear();
        diag::set_enabled(false);
    }

    #[test]
    fn the_commands_switch_the_log_and_hand_it_over_with_the_header() {
        let _g = LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        diagnostics_set(true);
        assert!(diagnostics_enabled());
        let on = diagnostics_report();
        assert!(on.contains("StompStation Control "), "{on}");
        assert!(on.contains("bluetooth scan on open"), "{on}");
        // the header goes in as one line of the log, not several
        assert!(on.contains("; bluetooth scan on open"), "{on}");
        diagnostics_clear();
        diagnostics_set(false);
        assert!(!diagnostics_enabled());
        // what was recorded can still be saved after switching off, and clearing empties it
        let off = diagnostics_report();
        assert!(off.starts_with("StompStation Control "), "{off}");
        assert!(!off.contains("; bluetooth scan on open"), "{off}");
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
