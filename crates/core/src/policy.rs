//! Which writes may go to a real pedal (USB or Bluetooth).
//!
//! Only writes already verified on hardware, or explicitly enabled by the user, are allowed:
//! parameter and `on_off` writes on blocks (`root\app\…`), the global volume and tempo (also under
//! `root\app\output`), preset select, the tuner's power and reference, and chain edits (including
//! parallel links, stored as `p`) saving the current preset, save as into the first empty slot, deleting a preset and reordering stored presets. Everything else (model select,  Settings actions, any write under
//! `root\sys` other than the Wi-Fi name and password, or under `root\settings` other than the tuner) works in the simulator only until the user
//! opts in per capability. One function decides, and the app, the UI mirror and the CLI all use it.

/// What a write does, for the purposes of the hardware gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteKind {
    /// One parameter / enum / item value, by path.
    Value,
    /// The whole signal chain (`root\app\router`).
    Chain,
    /// Amp / drive / IR model select. Confirmed over USB 2026-12-09: `stompctl select-model` chose a model just uploaded
    /// to an empty amp slot, the pedal held and played it, and the previous model was put back.
    Model,
    /// Switching the active preset (a footswitch-like performance action).
    PresetSelect,
    /// Saving the active preset into its slot.
    PresetSave,
    /// Reordering presets (`dmove`; confirmed on the pedal over USB 2026-12-05, including moves and swaps
    /// into and out of empty slots).
    PresetMove,
    /// Save as: storing the current sound under a new name in the FIRST empty slot, which is where the pedal
    /// puts it. Confirmed on the pedal over USB 2026-12-05.
    PresetStore,
    /// Starting a preset from a blank sound (clear the chain and reset what is left to defaults, then store it), as
    /// VoidX's Clear Chain does. Built from writes the pedal already takes; confirmed on a pedal over USB 2026-12-05.
    PresetNew,
    /// Storing a new preset in a chosen empty slot (save as, then the app swaps it there with `dmove`; confirmed on the
    /// pedal over USB 2026-12-05).
    PresetStoreAt,
    /// Assigning a parameter to a Live knob (F1-F4) by writing a controller's link.
    KnobAssign,
    /// Deleting a stored preset, leaving its slot empty (a blank-record `dwrite`; confirmed on the pedal over USB 2026-12-05).
    PresetDelete,
    /// Pointing a MIDI CC at a parameter through one of the pedal's controllers (source, CC address, link target and range).
    /// Confirmed over USB 2026-12-06: the address and a link target were written, read back, survived fresh reads and were
    /// put back (`stompctl ctl-assign`). Only `Client::assign_controller` writes these; plain value writes stay refused.
    ControllerAssign,
    /// Sending a MIDI test message (program or control change) to the pedal.
    MidiSend,
    /// Putting a NAM model on the pedal (`dwrite` chunks into `root\\nam_amp` or `nam_drive`, writer in `namfile.rs`).
    /// Confirmed over USB 2026-12-09: `stompctl send-model` put four models in empty amp slots (one, then three back to
    /// back), the pedal listed them, and the user selected one and played it. Not tried over Wi-Fi or Bluetooth.
    ModelUpload,
    /// Putting an IR on the pedal (the same `dwrite` chunks into `root\\ir_list`). Confirmed over USB 2026-12-06: VoidX
    /// uploaded an IR and a model through the recording proxy, and `stompctl send-ir` put a 48 kHz IR in an empty slot,
    /// which the pedal then listed, with the neighbouring slots untouched.
    IrUpload,
    /// Renaming, deleting or reordering a model or IR already on the pedal (`dwrite` of a name or blank record, `dmove`).
    /// Captured from VoidX through the recording proxy 2026-12-09 on the amp list, and confirmed on a pedal over USB the
    /// same day on the amp, IR and drive lists.
    ModelEdit,
    /// Installing firmware on a pedal in update mode (`Client::firmware_update_with`). The wire format was recorded from
    /// VoidX over USB 2026-12-08; our own sender has not been tried on a pedal, so it is simulator only until it has.
    FirmwareUpdate,
    /// A Settings action (clear chain, load default, factory reset).
    Action,
    /// Several value writes in ONE frame (`Client::write_many_checked`, used by the MIDI bridge). Confirmed over USB
    /// 2026-12-07: the pedal answers one line per write, in order, and 2, 4, 8 and 16 writes in a frame took the time
    /// of one (about 21 ms), 17 took two frames; every value was put back (`stompctl latency-batch`).
    ValueBatch,
}

/// The only `root\sys` nodes that may be written on a pedal: the Wi-Fi network name and password
/// (enabled 2026-12-05 after capturing VoidX's join and confirming `state` reads `CONNECTED`).
pub const WIFI_SSID: &str = "root\\sys\\wifi\\ssid";
pub const WIFI_PASSWORD: &str = "root\\sys\\wifi\\password";

/// The headphone output option (STEREO or MONO/L); enabled 2026-12-08 after a controlled USB write test.
pub const HEADPHONES: &str = "root\\settings\\misc\\headp";
pub const TUNER_ON: &str = "root\\settings\\tuner\\on_off";
pub const TUNER_REF: &str = "root\\settings\\tuner\\tuner\\ref";

fn is_simulator(source: &str) -> bool {
    source == "sim"
}

/// A controller's link (`...\\ctlN\\lnkM`): where knob assignments are guessed to live.
pub fn is_controller_link(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    let mut it = p.rsplit('\\');
    matches!((it.next(), it.next()), (Some(l), Some(c))
        if l.starts_with("lnk") && c.starts_with("ctl"))
}

/// Anything inside a controller (`...\\ctlN\\src`, `...\\address`, `...\\lnkM\\lnk`, its range): the source, CC address and
/// link targets of the pedal's six controllers.
pub fn is_controller_path(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    let segs: Vec<&str> = p.split('\\').collect();
    segs.iter().rev().skip(1).any(|s| {
        s.strip_prefix("ctl")
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    })
}

/// The target of a controller link: `...\\ctlN\\lnkM\\lnk` (holds a parameter path).
pub fn is_controller_target(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    let mut it = p.rsplit('\\');
    matches!((it.next(), it.next()), (Some("lnk"), Some(l)) if l.starts_with("lnk"))
        && is_controller_path(path)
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
        WriteKind::Model => Ok(()),
        WriteKind::PresetSave => Ok(()),
        WriteKind::PresetMove => Ok(()),
        WriteKind::PresetStore => Ok(()),
        WriteKind::PresetStoreAt => Ok(()),
        WriteKind::PresetNew => Ok(()),
        WriteKind::KnobAssign => refuse("assigning knobs"),
        WriteKind::ControllerAssign => Ok(()),
        WriteKind::MidiSend => refuse("sending MIDI"),
        WriteKind::PresetDelete => Ok(()),
        WriteKind::IrUpload => Ok(()),
        WriteKind::ModelUpload => Ok(()),
        // Confirmed on the pedal over USB 2026-12-09 on the amp, IR and drive lists (throwaway models: rename, a one-slot
        // swap, a longer move and back, delete; every other slot unchanged, data byte-identical afterwards).
        WriteKind::ModelEdit => Ok(()),
        WriteKind::FirmwareUpdate => refuse("installing firmware"),
        WriteKind::Action => refuse("settings actions"),
        WriteKind::ValueBatch => Ok(()),
        WriteKind::Value => {
            if path == TUNER_ON || path == TUNER_REF || path.eq_ignore_ascii_case(HEADPHONES) {
                Ok(())
            } else if is_controller_path(path) {
                refuse("assigning controllers")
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
            WriteKind::PresetStore,
            WriteKind::PresetStoreAt,
            WriteKind::PresetNew,
            WriteKind::KnobAssign,
            WriteKind::ControllerAssign,
            WriteKind::MidiSend,
            WriteKind::PresetDelete,
            WriteKind::ModelUpload,
            WriteKind::ModelEdit,
            WriteKind::IrUpload,
            WriteKind::FirmwareUpdate,
            WriteKind::Action,
            WriteKind::ValueBatch,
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
                HEADPHONES,
                "ROOT\\SETTINGS\\MISC\\HEADP",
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
            assert!(hardware_write_allowed(src, WriteKind::PresetStore, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::PresetDelete, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::PresetMove, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::PresetStoreAt, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::PresetNew, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::ControllerAssign, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::IrUpload, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::ValueBatch, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::Model, "").is_ok());
            assert!(hardware_write_allowed(src, WriteKind::ModelUpload, "").is_ok());
            // renaming, deleting and reordering: confirmed on the amp, IR and drive lists
            for list in ["root\\nam_amp", "root\\ir_list", "root\\nam_drive"] {
                assert!(hardware_write_allowed(src, WriteKind::ModelEdit, list).is_ok());
            }
            for k in [
                WriteKind::KnobAssign,
                WriteKind::MidiSend,
                WriteKind::FirmwareUpdate,
                WriteKind::Action,
            ] {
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
                "root\\app\\output\\pst\\ctl1\\lnk1",
                "root\\app\\output\\pst\\ctl1\\lnk1\\lnk",
                "root\\app\\output\\pst\\ctl2\\opt1_address",
                "root\\app\\output\\pst\\ctl3\\src",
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
