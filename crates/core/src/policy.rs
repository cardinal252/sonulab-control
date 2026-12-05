//! Which writes may go to a real pedal (USB or Bluetooth).
//!
//! Only writes already verified on hardware, or explicitly enabled by the user, are allowed:
//! parameter and `on_off` writes on blocks (`root\app\…`), the global volume and tempo (also under
//! `root\app\output`), preset select, the tuner's power and reference, and chain edits (including
//! parallel links, stored as `p`) and saving the current preset. Everything else (model select, preset reorder, Settings actions, any write under
//! `root\sys` other than the Wi-Fi name and password, or under `root\settings` other than the tuner) works in the simulator only until the user
//! opts in per capability. One function decides, and the app, the UI mirror and the CLI all use it.

/// What a write does, for the purposes of the hardware gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteKind {
    /// One parameter / enum / item value, by path.
    Value,
    /// The whole signal chain (`root\app\router`).
    Chain,
    /// Amp / drive / IR model select.
    Model,
    /// Switching the active preset (a footswitch-like performance action).
    PresetSelect,
    /// Saving the active preset into its slot.
    PresetSave,
    /// Reordering presets (`dmove`).
    PresetMove,
    /// A Settings action (clear chain, load default, factory reset).
    Action,
}

/// The only `root\sys` nodes that may be written on a pedal: the Wi-Fi network name and password
/// (enabled 2026-12-05 after capturing VoidX's join and confirming `state` reads `CONNECTED`).
pub const WIFI_SSID: &str = "root\\sys\\wifi\\ssid";
pub const WIFI_PASSWORD: &str = "root\\sys\\wifi\\password";

pub const TUNER_ON: &str = "root\\settings\\tuner\\on_off";
pub const TUNER_REF: &str = "root\\settings\\tuner\\tuner\\ref";

fn is_simulator(source: &str) -> bool {
    source == "sim"
}

fn under(path: &str, base: &str) -> bool {
    let p = path.to_ascii_lowercase();
    p == base || p.starts_with(&format!("{base}\\"))
}

/// `Ok` if a write of `kind` (to `path`, for `Value`) may be sent over `source`; otherwise the
/// reason, phrased for the user.
pub fn hardware_write_allowed(source: &str, kind: WriteKind, path: &str) -> Result<(), String> {
    if is_simulator(source) {
        return Ok(());
    }
    let refuse = |what: &str| {
        Err(format!(
            "{what} is only available in the simulator for now (not confirmed on the pedal yet)"
        ))
    };
    match kind {
        WriteKind::PresetSelect => Ok(()),
        WriteKind::Chain => Ok(()),
        WriteKind::Model => refuse("changing models"),
        WriteKind::PresetSave => Ok(()),
        WriteKind::PresetMove => refuse("reordering presets"),
        WriteKind::Action => refuse("settings actions"),
        WriteKind::Value => {
            if path == TUNER_ON || path == TUNER_REF {
                Ok(())
            } else if under(path, "root\\app\\router") || under(path, "root\\app\\preset") {
                refuse("changing the chain or preset")
            } else if under(path, "root\\app")
                || path.eq_ignore_ascii_case(WIFI_SSID)
                || path.eq_ignore_ascii_case(WIFI_PASSWORD)
            {
                Ok(())
            } else if under(path, "root\\sys") {
                refuse("writing system values")
            } else if under(path, "root\\settings") {
                refuse("changing settings")
            } else {
                refuse("writing outside the effect blocks")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_simulator_allows_everything() {
        for k in [
            WriteKind::Chain,
            WriteKind::Model,
            WriteKind::PresetSave,
            WriteKind::PresetMove,
            WriteKind::Action,
        ] {
            assert!(hardware_write_allowed("sim", k, "").is_ok());
        }
        assert!(hardware_write_allowed("sim", WriteKind::Value, "root\\sys\\key").is_ok());
    }

    #[test]
    fn hardware_allows_only_the_verified_writes() {
        for src in ["usb", "ble", "wifi"] {
            for p in [
                "root\\app\\gate\\on_off",
                "root\\app\\gate\\threshold",
                "root\\app\\output\\vol",
                "root\\app\\output\\tempo_bpm",
                TUNER_ON,
                TUNER_REF,
            ] {
                assert!(
                    hardware_write_allowed(src, WriteKind::Value, p).is_ok(),
                    "{p}"
                );
            }
            for p in [
                "root\\sys\\wifi\\ssid",
                "root\\sys\\wifi\\password",
                "ROOT\\SYS\\WIFI\\SSID",
            ] {
                assert!(
                    hardware_write_allowed(src, WriteKind::Value, p).is_ok(),
                    "{p}"
                );
            }
            assert!(hardware_write_allowed(src, WriteKind::PresetSelect, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::Chain, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::PresetSave, "").is_ok());
            for k in [WriteKind::Model, WriteKind::PresetMove, WriteKind::Action] {
                let e = hardware_write_allowed(src, k, "").unwrap_err();
                assert!(e.contains("simulator"), "{k:?}: {e}");
            }
            for p in [
                "root\\app\\router",
                "root\\app\\preset",
                "root\\sys\\key",
                "root\\sys\\wifi\\state",
                "root\\sys\\wifi",
                "root\\sys\\wifi\\ssid\\x",
                "root\\SYS\\pwd",
                "root\\settings\\misc\\anything",
                "root\\settings\\tuner\\tuner\\lvl",
                "root\\presets",
                "root\\usb\\mode",
            ] {
                assert!(
                    hardware_write_allowed(src, WriteKind::Value, p).is_err(),
                    "{p}"
                );
            }
        }
    }
}
