//! The input and output level meters (`root\sys\_meters`): a read-only peak in dB per channel.

use super::*;

const METERS: &str = "root\\sys\\_meters";

/// Peak levels in dB, -110 (silence) to 0. `None` where the pedal did not report a channel.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub(crate) struct Meters {
    pub(crate) inputs: [Option<f64>; 2],
    pub(crate) outputs: [Option<f64>; 2],
    /// Values under `root\\app` that changed on the pedal. The pedal hands each change to whichever read comes first
    /// (whatever path it names), so a meter read that dropped these would hide them from the app for good.
    pub(crate) changes: Vec<ValueChange>,
}

/// One read of the meter folder. Nothing is written, so the write gate does not apply; a read that fails
/// marks the session broken like any other read.
pub(crate) fn meters_in(session: Option<&mut Session>) -> Result<Meters, String> {
    let s = session.ok_or("not connected")?;
    // `root\\app` first, then the meters: a read takes every pending change, so the app's values must be read
    // before the meter read can clear them. Whatever it finds goes back to the app.
    let paths = ["root\\app".to_string(), METERS.to_string()];
    let changed = match s.client.refresh_paths_changes(&mut s.tree, &paths) {
        Ok(c) => c,
        Err(e) => {
            s.broken = true;
            return Err(err(e));
        }
    };
    let changes = changes(
        changed
            .into_iter()
            .filter(|(p, _)| !p.starts_with(METERS))
            .collect(),
    );
    let get = |n: &str| {
        s.tree
            .get(&format!("{METERS}\\{n}"))
            .and_then(|n| n.value.as_f64())
    };
    Ok(Meters {
        inputs: [get("_in0"), get("_in1")],
        outputs: [get("_out0"), get("_out1")],
        changes,
    })
}

#[tauri::command]
pub async fn read_meters<R: Runtime>(app: AppHandle<R>) -> Result<Meters, String> {
    with_session(app, meters_in).await
}
