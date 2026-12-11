//! The start screen's "unit report": connect once, read what the unit says about itself and hand it back without
//! building a session, so it works for a unit the app cannot otherwise use (an Original, a new firmware, a Core).
//! Read-only: only `info` and `browse root` are asked. Secrets are stripped here exactly as for a normal connect
//! (`snapshot_nodes`), and the web side removes them again when it writes the file.

use super::*;

#[derive(Serialize, Debug)]
pub(crate) struct UnitReportData {
    pub(crate) source: String,
    pub(crate) name: String,
    pub(crate) version: String,
    pub(crate) nodes: Vec<NodeDto>,
    /// Paths of lines the unit sent that could not be read (never their content).
    pub(crate) skipped: Vec<String>,
    /// What failed, in words, instead of the whole report failing.
    pub(crate) problems: Vec<String>,
}

/// Open `source`, ask `info` and `browse root`, and close again. A step that fails is reported in `problems` and
/// the rest still runs; only failing to open the link at all is an error.
pub(crate) fn gather(source: &str, address: Option<&str>) -> Result<UnitReportData, String> {
    let transport = open_transport(source, address)?;
    let mut client = Client::new(transport);
    let mut out = UnitReportData {
        source: source.to_string(),
        name: String::new(),
        version: String::new(),
        nodes: Vec::new(),
        skipped: Vec::new(),
        problems: Vec::new(),
    };
    match client.info() {
        Ok(i) => {
            out.name = i.name;
            out.version = i.version;
        }
        Err(e) => out
            .problems
            .push(format!("reading the name and firmware failed: {e}")),
    }
    match client.browse("root") {
        Ok(tree) => {
            out.nodes = snapshot_nodes(&tree);
            out.skipped = tree.skipped().to_vec();
            if out.nodes.is_empty() {
                out.problems.push("the unit sent no nodes".into());
            }
        }
        Err(e) => out
            .problems
            .push(format!("reading the settings failed: {e}")),
    }
    Ok(out)
}

/// Refuses while a pedal is connected (a unit takes one connection) or another connect is running.
pub(crate) fn gather_guarded(
    state: &AppState,
    poll: &TunerPoll,
    source: &str,
    address: Option<&str>,
) -> Result<UnitReportData, String> {
    if state.0.lock().map_err(err)?.is_some() {
        return Err("a unit is already connected: make the report from Settings > About".into());
    }
    connect_guarded(&poll.1, || gather(source, address))
}

/// Make the data for a unit report over `source` without connecting the app to it.
#[tauri::command]
pub async fn unit_report_data<R: Runtime>(
    source: String,
    address: Option<String>,
    app: AppHandle<R>,
) -> Result<UnitReportData, String> {
    blocking(move || {
        gather_guarded(
            &app.state::<AppState>(),
            &app.state::<TunerPoll>(),
            &source,
            address.as_deref(),
        )
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_simulator_gives_a_report_with_no_secrets() {
        let d = gather("sim", None).unwrap();
        assert!(d.problems.is_empty(), "{:?}", d.problems);
        assert!(d.name.contains("StompStation"));
        assert!(d.nodes.len() > 100);
        let json = serde_json::to_string(&d.nodes).unwrap();
        for n in &d.nodes {
            if n.path.eq_ignore_ascii_case("root\\sys\\key") {
                assert_eq!(n.meta["value"], "");
            }
        }
        assert!(!json.contains("\"pwd\":\"x\""));
    }

    #[test]
    fn an_unknown_source_is_an_error_not_a_report() {
        assert!(gather("nope", None).unwrap_err().contains("unknown source"));
    }

    #[test]
    fn it_refuses_while_connected() {
        let state = AppState::default();
        let poll = TunerPoll::default();
        connect_in(&state, &poll, "sim", None).unwrap();
        let e = gather_guarded(&state, &poll, "sim", None).unwrap_err();
        assert!(e.contains("already connected"), "{e}");
    }
}
