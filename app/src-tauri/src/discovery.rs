//! Finding pedals for the start screen (USB ports, the local network, Bluetooth).

use super::*;

/// A pedal the start screen found, with how to connect to it.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Discovered {
    /// `usb`, `ble` or `wifi`: the `source` to pass to `connect`.
    pub(crate) source: String,
    pub(crate) name: String,
    /// The port path (`usb`) or `ip:port` (`wifi`) to pass as `address`; none for Bluetooth.
    pub(crate) address: Option<String>,
    /// Signal strength in dBm where the scan reports one (Bluetooth only); none otherwise.
    pub(crate) signal: Option<i16>,
}

/// How long the network and Bluetooth scans listen.
pub(crate) const SCAN_WAIT: Duration = Duration::from_secs(3);

/// Look for pedals on USB ports and the local network at once, and over Bluetooth when asked. A transport
/// that is unavailable (no adapter, no network) just contributes nothing.
// coverage: what the scans find needs real hardware or network announcements; `discovered` puts it together and is tested.
pub(crate) fn scan_devices(bluetooth: bool) -> Vec<Discovered> {
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    let ports = stomp_core::serial::find_ports().unwrap_or_default();
    #[cfg(any(target_os = "ios", target_os = "android"))]
    let ports = Vec::new();
    let wifi = std::thread::spawn(|| stomp_core::net::discover(SCAN_WAIT).unwrap_or_default());
    // Bluetooth is only scanned on request: the first scan makes macOS ask for permission.
    #[cfg(not(target_os = "android"))]
    let ble = bluetooth
        .then(|| std::thread::spawn(|| stomp_core::ble::scan_found(SCAN_WAIT).unwrap_or_default()))
        .map(|h| h.join().unwrap_or_default())
        .unwrap_or_default();
    #[cfg(target_os = "android")]
    let ble = {
        let _ = bluetooth;
        Vec::new()
    };
    let wifi = wifi.join().unwrap_or_default();
    stomp_core::diag::log(
        "scan",
        format!(
            "bluetooth {}: {} usb port(s), {} on the network, {} over bluetooth",
            if bluetooth { "on" } else { "off" },
            ports.len(),
            wifi.len(),
            ble.len()
        ),
    );
    discovered(ports, wifi, ble)
}

/// The start screen's list: USB ports first, then pedals on the network, then Bluetooth ones.
pub(crate) fn discovered(
    ports: Vec<String>,
    wifi: Vec<stomp_core::net::Found>,
    ble: Vec<stomp_core::net::BleFound>,
) -> Vec<Discovered> {
    let usb = ports.into_iter().map(|port| Discovered {
        source: "usb".into(),
        name: "StompStation PRO".into(),
        address: Some(port),
        signal: None,
    });
    let net = wifi.into_iter().map(|f| Discovered {
        source: "wifi".into(),
        name: f.name,
        address: Some(f.address),
        signal: None,
    });
    let bt = ble.into_iter().map(|f| Discovered {
        source: "ble".into(),
        name: f.name,
        address: None,
        signal: f.rssi,
    });
    usb.chain(net).chain(bt).collect()
}

/// Should the start screen look over Bluetooth on its own? Yes in release builds on desktop and
/// iOS (the bundle carries the usage string, the system asks once). Debug builds are often
/// launched from another app (an IDE, Claude) whose permissions macOS checks instead, and an
/// unlisted Bluetooth request aborts the process, so they wait for the button. Android has no
/// Bluetooth path. `STOMPSTATION_BLUETOOTH=0|1` overrides.
pub(crate) fn bluetooth_default_for(env: Option<&str>, release: bool, android: bool) -> bool {
    match env {
        Some("1") => true,
        Some("0") => false,
        _ => release && !android,
    }
}

#[tauri::command]
pub fn bluetooth_default() -> bool {
    bluetooth_default_for(
        std::env::var("STOMPSTATION_BLUETOOTH").ok().as_deref(),
        !cfg!(debug_assertions),
        cfg!(target_os = "android"),
    )
}

/// The `connect` sources this build can open: no USB serial on iOS and Android, no Bluetooth on Android.
pub(crate) fn available_sources_for(mobile: bool, android: bool) -> Vec<&'static str> {
    let mut v = Vec::new();
    if !mobile {
        v.push("usb");
    }
    if !android {
        v.push("ble");
    }
    v.extend(["wifi", "sim"]);
    v
}

#[tauri::command]
pub fn available_sources() -> Vec<&'static str> {
    available_sources_for(
        cfg!(any(target_os = "ios", target_os = "android")),
        cfg!(target_os = "android"),
    )
}

/// Find the pedals that are available right now, for the start screen.
#[tauri::command]
pub async fn scan(bluetooth: bool) -> Result<Vec<Discovered>, String> {
    blocking(move || Ok(scan_devices(bluetooth))).await
}
