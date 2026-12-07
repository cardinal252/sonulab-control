//! Connection progress for the screen: which step a connect is on, and how many bytes of the current reply have
//! arrived. A transport reports into a process-wide sink that the app sets for the length of a connect; with no
//! sink (the CLI, tests) every call does nothing.
//!
//! Text here is shown to the user, so it never holds a device id, key or other secret (only the advertised name).

use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Progress {
    /// A new step, in plain words ("Looking for the pedal over Bluetooth").
    Stage(String),
    /// Bytes of the reply being received so far (the whole tree is ~100 KB).
    Bytes(usize),
}

pub type Sink = Arc<dyn Fn(Progress) + Send + Sync>;

static SINK: Mutex<Option<Sink>> = Mutex::new(None);

/// Install (or with `None` remove) the sink. One connect runs at a time, so one sink is enough.
pub fn set_sink(sink: Option<Sink>) {
    if let Ok(mut g) = SINK.lock() {
        *g = sink;
    }
}

fn send(p: Progress) {
    // Clone out of the lock so a slow sink never blocks another thread's report.
    let sink = SINK.lock().ok().and_then(|g| g.clone());
    if let Some(s) = sink {
        s(p);
    }
}

pub fn stage(text: impl Into<String>) {
    send(Progress::Stage(text.into()));
}

pub fn bytes(n: usize) {
    send(Progress::Bytes(n));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as M;

    static SERIAL: M<()> = M::new(());

    #[test]
    fn reports_reach_the_sink_and_stop_when_it_is_removed() {
        let _g = SERIAL.lock().unwrap();
        let seen = Arc::new(M::new(Vec::new()));
        let s = seen.clone();
        set_sink(Some(Arc::new(move |p| s.lock().unwrap().push(p))));
        stage("Looking");
        bytes(10);
        set_sink(None);
        stage("ignored");
        assert_eq!(
            *seen.lock().unwrap(),
            [Progress::Stage("Looking".into()), Progress::Bytes(10)]
        );
    }
}
