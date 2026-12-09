//! Commands that change the pedal (presets, chain, models, IRs, MIDI, Wi-Fi, single values). Every one goes through
//! `hardware_write_allowed` and the editing lock; the logic is in the plain `*_in` functions the tests drive.

use super::*;

/// Switching preset is a performance action (like the pedal's footswitches), so it
/// does not need the editing lock.
pub(crate) fn select_preset_in(
    session: Option<&mut Session>,
    name: &str,
) -> Result<Vec<ValueChange>, String> {
    let s = session.ok_or("not connected")?;
    hardware_write_allowed(&s.source, WriteKind::PresetSelect, "")?;
    Ok(changes(
        s.client
            .select_preset(&mut s.tree, name)
            .map_err(|e| note_link(s, e))?,
    ))
}

pub(crate) fn set_chain_in(
    session: Option<&mut Session>,
    value: &Value,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::Chain, "root\\app\\router")?;
    Ok(changes(
        s.client
            .set_chain(&mut s.tree, value)
            .map_err(|e| note_link(s, e))?,
    ))
}

/// Saving writes the preset slot: simulator-only until the protocol is confirmed.
pub(crate) fn save_preset_in(session: Option<&mut Session>) -> Result<(), String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetSave, "")?;
    s.client.save_preset(&s.tree).map_err(|e| note_link(s, e))
}

/// Preset reorder (`dmove`, the pedal echoes the request and the list is read back).
pub(crate) fn move_preset_in(
    session: Option<&mut Session>,
    from: usize,
    to: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetMove, "")?;
    s.client
        .move_preset(&mut s.tree, from, to)
        .map_err(|e| note_link(s, e))?;
    let v = s
        .tree
        .get("root\\presets")
        .map(|n| n.value.clone())
        .unwrap_or(Value::Null);
    Ok(vec![ValueChange {
        path: "root\\presets".into(),
        value: v,
    }])
}

/// Preset swap (two `dmove`s).
pub(crate) fn swap_presets_in(
    session: Option<&mut Session>,
    a: usize,
    b: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetMove, "")?;
    s.client
        .swap_presets(&mut s.tree, a, b)
        .map_err(|e| note_link(s, e))?;
    let v = s
        .tree
        .get("root\\presets")
        .map(|n| n.value.clone())
        .unwrap_or(Value::Null);
    Ok(vec![ValueChange {
        path: "root\\presets".into(),
        value: v,
    }])
}

/// Store the current sound as a new preset, in `slot` (an empty one) or the first empty slot. The write is
/// the plain save with a new name (`value` first), which the real pedal took on 2026-12-05 for the first
/// empty slot; any other slot needs the unconfirmed `dmove` swap, so that stays simulator-only.
pub(crate) fn store_preset_in(
    session: Option<&mut Session>,
    name: &str,
    slot: Option<usize>,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    let first_empty = s
        .tree
        .get("root\\presets")
        .and_then(|n| n.value.as_array())
        .and_then(|a| a.iter().position(|v| v.as_str() == Some("")));
    let kind = if slot.is_none() || slot == first_empty {
        WriteKind::PresetStore
    } else {
        WriteKind::PresetStoreAt
    };
    hardware_write_allowed(&s.source, kind, "")?;
    let (_, ch) = s
        .client
        .store_preset(&mut s.tree, name, slot)
        .map_err(|e| note_link(s, e))?;
    Ok(changes(ch))
}

/// A new BLANK preset: the working sound is cleared (as VoidX's Clear Chain does) and stored under `name`.
/// Simulator only until it has been tried on a pedal (`PresetNew`).
pub(crate) fn new_preset_in(
    session: Option<&mut Session>,
    name: &str,
    slot: Option<usize>,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetNew, "")?;
    let first_empty = s
        .tree
        .get("root\\presets")
        .and_then(|n| n.value.as_array())
        .and_then(|a| a.iter().position(|v| v.as_str() == Some("")));
    let kind = if slot.is_none() || slot == first_empty {
        WriteKind::PresetStore
    } else {
        WriteKind::PresetStoreAt
    };
    hardware_write_allowed(&s.source, kind, "")?;
    let (_, ch) = s
        .client
        .new_preset(&mut s.tree, name, slot)
        .map_err(|e| note_link(s, e))?;
    Ok(changes(ch))
}

/// Delete a stored preset (a blank-record `dwrite`, confirmed on the pedal 2026-12-05).
pub(crate) fn delete_preset_in(
    session: Option<&mut Session>,
    slot: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::PresetDelete, "")?;
    Ok(changes(
        s.client
            .delete_preset(&mut s.tree, slot)
            .map_err(|e| note_link(s, e))?,
    ))
}

/// Put a library IR in an empty IR slot (`WriteKind::IrUpload`, confirmed on a pedal over USB 2026-12-06).
#[cfg(test)]
pub(crate) fn upload_ir_in(
    session: Option<&mut Session>,
    slot: usize,
    name: &str,
    wav: &[u8],
) -> Result<Vec<ValueChange>, String> {
    upload_ir_progress_in(session, slot, name, wav, &mut |_, _| {})
}

/// [`upload_ir_in`], reporting `(chunks done, chunks in all)` as the pedal acknowledges them.
pub(crate) fn upload_ir_progress_in(
    session: Option<&mut Session>,
    slot: usize,
    name: &str,
    wav: &[u8],
    progress: &mut dyn FnMut(usize, usize),
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::IrUpload, "")?;
    Ok(changes(
        s.client
            .upload_ir_with(&mut s.tree, slot, name, wav, progress)
            .map_err(|e| note_link(s, e))?,
    ))
}

/// Put a library model in an empty slot of the amp or drive list (`WriteKind::ModelUpload`: simulator only until a
/// pedal has taken one of our uploads), reporting `(chunks done, chunks in all)` as the pedal acknowledges them.
pub(crate) fn upload_model_progress_in(
    session: Option<&mut Session>,
    list: &str,
    slot: usize,
    name: &str,
    nam: &[u8],
    progress: &mut dyn FnMut(usize, usize),
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::ModelUpload, "")?;
    Ok(changes(
        s.client
            .upload_model_with(&mut s.tree, list, slot, name, nam, progress)
            .map_err(|e| note_link(s, e))?,
    ))
}

fn list_change(s: &Session, list: &str) -> Vec<ValueChange> {
    s.tree
        .get(list)
        .map(|n| {
            vec![ValueChange {
                path: list.to_string(),
                value: n.value.clone(),
            }]
        })
        .unwrap_or_default()
}

/// Rename a model or IR on the pedal (`WriteKind::ModelEdit`: confirmed on a pedal, amp, IR and drive lists).
pub(crate) fn rename_model_in(
    session: Option<&mut Session>,
    list: &str,
    slot: usize,
    name: &str,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::ModelEdit, list)?;
    s.client
        .rename_model(&mut s.tree, list, slot, name)
        .map_err(|e| note_link(s, e))?;
    Ok(list_change(s, list))
}

/// Empty a model or IR slot on the pedal (`WriteKind::ModelEdit`).
pub(crate) fn delete_model_in(
    session: Option<&mut Session>,
    list: &str,
    slot: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::ModelEdit, list)?;
    s.client
        .delete_model(&mut s.tree, list, slot)
        .map_err(|e| note_link(s, e))?;
    Ok(list_change(s, list))
}

/// Move a model or IR to another slot of its list (`WriteKind::ModelEdit`).
pub(crate) fn move_model_in(
    session: Option<&mut Session>,
    list: &str,
    from: usize,
    to: usize,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::ModelEdit, list)?;
    s.client
        .move_model(&mut s.tree, list, from, to)
        .map_err(|e| note_link(s, e))?;
    Ok(list_change(s, list))
}

/// Read a model back off the pedal: its name on the pedal and its `.nam` bytes. Reading changes nothing, so it needs
/// neither editing nor the write policy.
pub(crate) fn download_model_in(
    session: Option<&mut Session>,
    list: &str,
    slot: usize,
    progress: &mut dyn FnMut(usize, usize),
) -> Result<(String, Vec<u8>), String> {
    let s = session.ok_or("not connected")?;
    let name = s
        .tree
        .strings(list)
        .and_then(|l| l.get(slot).cloned())
        .filter(|n| !n.is_empty())
        .ok_or("that slot is empty")?;
    let bytes = s
        .client
        .download_model(&s.tree, list, slot, progress)
        .map_err(|e| note_link(s, e))?;
    Ok((name, bytes))
}

/// Live knob (F1-F4) assignment: where the pedal stores it is a guess, so simulator-only.
pub(crate) fn assign_knob_in(
    session: Option<&mut Session>,
    ctl: &str,
    target: &str,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::KnobAssign, ctl)?;
    Ok(changes(
        s.client
            .assign_knob(&mut s.tree, ctl, target)
            .map_err(|e| note_link(s, e))?,
    ))
}

/// Point a MIDI CC at a parameter through one of the pedal's controllers (source, CC address, link target and
/// range). The tree shows these nodes but no write to them was tried on the pedal, so simulator-only.
#[allow(clippy::too_many_arguments)]
pub(crate) fn assign_controller_in(
    session: Option<&mut Session>,
    ctl: &str,
    slot: u8,
    cc: u8,
    target: &str,
    min: f64,
    max: f64,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::ControllerAssign, ctl)?;
    let link = stomp_core::ControllerLink {
        slot,
        cc,
        target: target.to_string(),
        min,
        max,
    };
    Ok(changes(
        s.client
            .assign_controller(&mut s.tree, ctl, &link)
            .map_err(|e| note_link(s, e))?,
    ))
}

#[derive(Serialize)]
pub(crate) struct MidiResult {
    pub(crate) note: String,
    pub(crate) changes: Vec<ValueChange>,
}

/// MIDI test message ("pc" or "cc"; channel 1-16). Simulator only: a real pedal takes MIDI on its own
/// input, which this app cannot reach yet. It can change the sound, so it needs editing on.
pub(crate) fn send_midi_in(
    session: Option<&mut Session>,
    kind: &str,
    channel: u8,
    number: u8,
    value: u8,
) -> Result<MidiResult, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::MidiSend, "")?;
    let msg = match kind {
        "pc" => MidiMessage::ProgramChange {
            channel,
            program: number,
        },
        "cc" => MidiMessage::ControlChange {
            channel,
            controller: number,
            value,
        },
        _ => return Err("unknown MIDI message".into()),
    };
    let (note, ch) = s
        .client
        .send_midi(&mut s.tree, msg)
        .map_err(|e| note_link(s, e))?;
    Ok(MidiResult {
        note,
        changes: changes(ch),
    })
}

/// Model/IR pickers: the write format is assumed from the preset plist and unconfirmed, so
/// simulator-only until the user opts in.
pub(crate) fn select_model_in(
    session: Option<&mut Session>,
    path: &str,
    name: &str,
) -> Result<Vec<ValueChange>, String> {
    let s = editable(session)?;
    hardware_write_allowed(&s.source, WriteKind::Model, path)?;
    Ok(changes(
        s.client
            .select_model(&mut s.tree, path, name)
            .map_err(|e| note_link(s, e))?,
    ))
}

#[tauri::command]
pub async fn select_model<R: Runtime>(
    path: String,
    name: String,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| select_model_in(s, &path, &name)).await
}

#[tauri::command]
pub async fn select_preset<R: Runtime>(
    name: String,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    // MIDI bridge values still waiting belonged to the sound being left: never write them onto the new preset.
    app.state::<bridge::BridgeState>().clear_pending();
    with_session(app, move |s| select_preset_in(s, &name)).await
}

#[tauri::command]
pub async fn set_chain<R: Runtime>(
    value: Value,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| set_chain_in(s, &value)).await
}

#[tauri::command]
pub async fn save_preset<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    with_session(app, save_preset_in).await
}

#[tauri::command]
pub async fn store_preset<R: Runtime>(
    name: String,
    slot: Option<usize>,
    blank: Option<bool>,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| {
        if blank.unwrap_or(false) {
            new_preset_in(s, &name, slot)
        } else {
            store_preset_in(s, &name, slot)
        }
    })
    .await
}

#[tauri::command]
pub async fn delete_preset<R: Runtime>(
    slot: usize,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| delete_preset_in(s, slot)).await
}

#[tauri::command]
pub async fn upload_ir<R: Runtime>(
    slot: usize,
    name: String,
    id: String,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    let wav = tone3000::library_ir_bytes(&app, &id)?;
    let events = app.clone();
    with_session(app, move |s| {
        // Progress goes to the screen as `ir-progress` events: over Bluetooth the chunks take several seconds.
        upload_ir_progress_in(s, slot, &name, &wav, &mut |done, total| {
            let _ = events.emit(
                "ir-progress",
                serde_json::json!({ "done": done, "total": total }),
            );
        })
    })
    .await
}

#[tauri::command]
pub async fn upload_model<R: Runtime>(
    list: String,
    slot: usize,
    name: String,
    id: String,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    let nam = tone3000::library_model_bytes(&app, &id)?;
    let events = app.clone();
    with_session(app, move |s| {
        // Same `ir-progress` event as an IR upload: the screen only shows one upload at a time.
        upload_model_progress_in(s, &list, slot, &name, &nam, &mut |done, total| {
            let _ = events.emit(
                "ir-progress",
                serde_json::json!({ "done": done, "total": total }),
            );
        })
    })
    .await
}

#[tauri::command]
pub async fn rename_model<R: Runtime>(
    list: String,
    slot: usize,
    name: String,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| rename_model_in(s, &list, slot, &name)).await
}

#[tauri::command]
pub async fn delete_model<R: Runtime>(
    list: String,
    slot: usize,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| delete_model_in(s, &list, slot)).await
}

#[tauri::command]
pub async fn move_model<R: Runtime>(
    list: String,
    from: usize,
    to: usize,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| move_model_in(s, &list, from, to)).await
}

/// Copy a model off the pedal into the library (folder "From pedal"); resolves to the new library item.
#[tauri::command]
pub async fn download_model<R: Runtime>(
    list: String,
    slot: usize,
    app: AppHandle<R>,
) -> Result<tone3000::LibraryItem, String> {
    let events = app.clone();
    let (name, bytes) = with_session(app.clone(), move |s| {
        download_model_in(s, &list, slot, &mut |done, total| {
            let _ = events.emit(
                "ir-progress",
                serde_json::json!({ "done": done, "total": total }),
            );
        })
    })
    .await?;
    tone3000::library_add_model(&app, &name, &bytes)
}

#[tauri::command]
pub async fn assign_knob<R: Runtime>(
    ctl: String,
    target: String,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| assign_knob_in(s, &ctl, &target)).await
}

#[tauri::command]
pub async fn assign_controller<R: Runtime>(
    ctl: String,
    slot: u8,
    cc: u8,
    target: String,
    min: f64,
    max: f64,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| {
        assign_controller_in(s, &ctl, slot, cc, &target, min, max)
    })
    .await
}

#[tauri::command]
pub async fn send_midi<R: Runtime>(
    kind: String,
    channel: u8,
    number: u8,
    value: u8,
    app: AppHandle<R>,
) -> Result<MidiResult, String> {
    with_session(app, move |s| send_midi_in(s, &kind, channel, number, value)).await
}

#[tauri::command]
pub async fn swap_presets<R: Runtime>(
    a: usize,
    b: usize,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| swap_presets_in(s, a, b)).await
}

#[tauri::command]
pub async fn move_preset<R: Runtime>(
    from: usize,
    to: usize,
    app: AppHandle<R>,
) -> Result<Vec<ValueChange>, String> {
    with_session(app, move |s| move_preset_in(s, from, to)).await
}

/// Validate (stomp-core's `validate_write`), write, and return the value the device reports.
/// Rejected writes never reach the device.
/// The only tuner writes: power and reference pitch. They work on hardware and while the editing
/// lock is on (the tuner is a performance tool, like switching presets).
pub(crate) const TUNER_LEVEL: &str = "root\\settings\\tuner\\tuner\\lvl";

pub(crate) fn write_in(
    session: Option<&mut Session>,
    path: &str,
    value: &Value,
) -> Result<ValueChange, String> {
    let s = session.ok_or("not connected")?;
    hardware_write_allowed(&s.source, WriteKind::Value, path)?;
    if path != TUNER_ON && path != TUNER_REF {
        require_editing(s)?;
    }
    let reported = s
        .client
        .write_checked(&mut s.tree, path, value)
        .map_err(|e| note_link(s, e))?;
    Ok(ValueChange {
        path: path.to_string(),
        value: reported,
    })
}

/// Write several parameters, one result per item and in order. Each goes through the same gate, editing lock and
/// validation as [`write_in`]; the ones that pass are sent in a single frame when the connection may do that
/// (`WriteKind::ValueBatch`, allowed on every connection since 2026-12-07), else one at a time. A link failure fails every item that was
/// in flight and marks the link broken, as `write_in` does.
pub(crate) fn write_many_in(
    session: Option<&mut Session>,
    items: &[(String, Value)],
) -> Vec<Result<ValueChange, String>> {
    let Some(s) = session else {
        return items.iter().map(|_| Err("not connected".into())).collect();
    };
    let batch =
        items.len() > 1 && hardware_write_allowed(&s.source, WriteKind::ValueBatch, "").is_ok();
    if !batch {
        return items
            .iter()
            .map(|(p, v)| write_in(Some(&mut *s), p, v))
            .collect();
    }
    let mut results: Vec<Option<Result<ValueChange, String>>> =
        items.iter().map(|_| None).collect();
    let mut send: Vec<usize> = Vec::new();
    for (i, (path, _)) in items.iter().enumerate() {
        let allowed = hardware_write_allowed(&s.source, WriteKind::Value, path).and_then(|()| {
            if path != TUNER_ON && path != TUNER_REF {
                require_editing(s)
            } else {
                Ok(())
            }
        });
        match allowed {
            Ok(()) => send.push(i),
            Err(e) => results[i] = Some(Err(e)),
        }
    }
    let list: Vec<(String, Value)> = send.iter().map(|&i| items[i].clone()).collect();
    match s.client.write_many_checked(&mut s.tree, &list) {
        Ok(done) => {
            for (&i, r) in send.iter().zip(done) {
                results[i] = Some(match r {
                    Ok(value) => Ok(ValueChange {
                        path: items[i].0.clone(),
                        value,
                    }),
                    Err(e) => Err(err(e)),
                });
            }
        }
        Err(e) => {
            let msg = note_link(s, e);
            for &i in &send {
                results[i] = Some(Err(msg.clone()));
            }
        }
    }
    results
        .into_iter()
        .map(|r| r.unwrap_or_else(|| Err("not sent".into())))
        .collect()
}

/// Give the pedal a Wi-Fi network. Allowed on the pedal (the one `root\sys` exception, see
/// `hardware_write_allowed`); editing must be on. The name and password are validated, sent, and never stored or echoed.
pub(crate) fn join_wifi_in(
    session: Option<&mut Session>,
    ssid: &str,
    password: &str,
) -> Result<String, String> {
    let s = session.ok_or("not connected")?;
    hardware_write_allowed(&s.source, WriteKind::Value, stomp_core::client::WIFI_SSID)?;
    require_editing(s)?;
    s.client
        .join_wifi(ssid, password)
        .map_err(|e| note_link(s, e))?;
    s.client.wifi_state().map_err(|e| note_link(s, e))
}

#[tauri::command]
pub async fn join_wifi<R: Runtime>(
    ssid: String,
    password: String,
    app: AppHandle<R>,
) -> Result<String, String> {
    with_session(app, move |s| join_wifi_in(s, &ssid, &password)).await
}

/// The pedal's Wi-Fi state text only (never the network name or password). Read-only.
#[tauri::command]
pub async fn wifi_state<R: Runtime>(app: AppHandle<R>) -> Result<String, String> {
    with_session(app, wifi_state_in).await
}

/// The network name the pedal has stored (read-only; the password is never read).
#[tauri::command]
pub async fn wifi_network<R: Runtime>(app: AppHandle<R>) -> Result<String, String> {
    with_session(app, wifi_network_in).await
}

pub(crate) fn wifi_network_in(session: Option<&mut Session>) -> Result<String, String> {
    let s = session.ok_or("not connected")?;
    s.client.wifi_ssid().map_err(|e| note_link(s, e))
}

pub(crate) fn wifi_state_in(session: Option<&mut Session>) -> Result<String, String> {
    let s = session.ok_or("not connected")?;
    s.client.wifi_state().map_err(|e| note_link(s, e))
}

/// One parameter of a `write_values` call.
#[derive(serde::Deserialize, Debug, Clone)]
pub struct WriteItem {
    pub path: String,
    pub value: Value,
}

/// What became of one item of `write_values`: the device's value, or why it was not written.
#[derive(Serialize, Debug, Clone)]
pub struct WriteOutcome {
    pub change: Option<ValueChange>,
    pub error: Option<String>,
}

/// Write several parameters at once (templates, undo, A/B compare): one answer per item, in order, one failing does
/// not stop the others, and where the connection allows it they travel as one message to the pedal.
#[tauri::command]
pub async fn write_values<R: Runtime>(
    items: Vec<WriteItem>,
    app: AppHandle<R>,
) -> Result<Vec<WriteOutcome>, String> {
    with_session(app, move |s| {
        let list: Vec<(String, Value)> = items.into_iter().map(|i| (i.path, i.value)).collect();
        Ok(write_many_in(s, &list)
            .into_iter()
            .map(|r| match r {
                Ok(change) => WriteOutcome {
                    change: Some(change),
                    error: None,
                },
                Err(e) => WriteOutcome {
                    change: None,
                    error: Some(e),
                },
            })
            .collect())
    })
    .await
}

/// Write one parameter. Only float/enum/simple item nodes outside `root\sys` and
/// `root\presets` are accepted; see `Tree::validate_write`.
#[tauri::command]
pub async fn write_value<R: Runtime>(
    path: String,
    value: Value,
    app: AppHandle<R>,
) -> Result<ValueChange, String> {
    with_session(app, move |s| write_in(s, &path, &value)).await
}
