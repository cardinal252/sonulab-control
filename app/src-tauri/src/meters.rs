//! The input and output level meters (`root\sys\_meters`): a read-only peak in dB per channel.

use super::*;

const METERS: &str = "root\\sys\\_meters";

/// Peak levels in dB, -110 (silence) to 0. `None` where the pedal did not report a channel.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub(crate) struct Meters {
    pub(crate) inputs: [Option<f64>; 2],
    pub(crate) outputs: [Option<f64>; 2],
}

/// One read of the meter folder. Nothing is written, so the write gate does not apply; a read that fails
/// marks the session broken like any other read.
pub(crate) fn meters_in(session: Option<&mut Session>) -> Result<Meters, String> {
    let s = session.ok_or("not connected")?;
    if let Err(e) = s.client.refresh_changes(&mut s.tree, METERS) {
        s.broken = true;
        return Err(err(e));
    }
    let get = |n: &str| {
        s.tree
            .get(&format!("{METERS}\\{n}"))
            .and_then(|n| n.value.as_f64())
    };
    Ok(Meters {
        inputs: [get("_in0"), get("_in1")],
        outputs: [get("_out0"), get("_out1")],
    })
}

#[tauri::command]
pub async fn read_meters<R: Runtime>(app: AppHandle<R>) -> Result<Meters, String> {
    with_session(app, meters_in).await
}
