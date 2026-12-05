use crate::error::{Error, Result};
use crate::frame::{lenient_json, split_lines, split_path_json};
use crate::node::Tree;
use serde_json::Value;

/// One request/response exchange. Implementations: serial, simulator (BLE/TCP later).
pub trait Transport {
    /// Send `lines` as one frame and return the response frame's text (NUL removed).
    fn request(&mut self, lines: &[String]) -> Result<String>;
}

impl<T: Transport + ?Sized> Transport for Box<T> {
    fn request(&mut self, lines: &[String]) -> Result<String> {
        (**self).request(lines)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct DeviceInfo {
    pub name: String,
    pub version: String,
    pub id: String,
}

/// Paths go straight into a request line, so they must not contain line breaks or NUL
/// (which would start a second command or end the frame early).
fn check_path(path: &str) -> Result<()> {
    if path.contains(['\r', '\n', '\0']) {
        return Err(Error::Rejected("path contains control characters".into()));
    }
    Ok(())
}

pub const WIFI_SSID: &str = "root\\sys\\wifi\\ssid";
pub const WIFI_PASSWORD: &str = "root\\sys\\wifi\\password";
pub const WIFI_STATE: &str = "root\\sys\\wifi\\state";

/// Check a network name and password before they are sent: an SSID is 1 to 32 bytes, a WPA
/// passphrase 8 to 63 characters (empty means an open network); no control characters in either
/// (they would break the request line). The error never repeats the values.
pub fn validate_wifi(ssid: &str, password: &str) -> Result<()> {
    let bad = |s: &str| s.chars().any(char::is_control);
    if ssid.is_empty() || ssid.len() > 32 {
        return Err(Error::Rejected(
            "the network name must be 1 to 32 characters".into(),
        ));
    }
    if !password.is_empty() && !(8..=63).contains(&password.chars().count()) {
        return Err(Error::Rejected(
            "the password must be 8 to 63 characters (or empty for an open network)".into(),
        ));
    }
    if bad(ssid) || bad(password) {
        return Err(Error::Rejected(
            "the network name and password cannot contain control characters".into(),
        ));
    }
    Ok(())
}

pub struct Client<T: Transport> {
    transport: T,
}

impl<T: Transport> Client<T> {
    pub fn new(transport: T) -> Self {
        Self { transport }
    }

    pub fn into_inner(self) -> T {
        self.transport
    }

    /// Read a single node value.
    pub fn read_value(&mut self, path: &str) -> Result<Value> {
        check_path(path)?;
        let resp = self.transport.request(&[format!("read {path}")])?;
        for line in split_lines(&resp) {
            let (p, json) = split_path_json(line);
            if p == path {
                let v: Value = lenient_json(json.unwrap_or("null"))?;
                return Ok(v.get("value").cloned().unwrap_or(Value::Null));
            }
        }
        Err(Error::NotFound(path.to_string()))
    }

    pub fn info(&mut self) -> Result<DeviceInfo> {
        let text = |v: Value| v.as_str().unwrap_or("").to_string();
        Ok(DeviceInfo {
            name: text(self.read_value("root\\sys\\_name")?),
            version: text(self.read_value("root\\sys\\_ver")?),
            id: text(self.read_value("root\\sys\\_id")?),
        })
    }

    /// Fetch a node and all descendants with metadata.
    pub fn browse(&mut self, path: &str) -> Result<Tree> {
        check_path(path)?;
        Tree::from_browse(&self.transport.request(&[format!("browse {path}")])?)
    }

    /// Refresh values of `path` and below in an existing tree; returns number of changes.
    pub fn refresh(&mut self, tree: &mut Tree, path: &str) -> Result<usize> {
        Ok(self.refresh_changes(tree, path)?.len())
    }

    /// Like [`Client::refresh`] but returns every changed `(path, new value)`.
    pub fn refresh_changes(&mut self, tree: &mut Tree, path: &str) -> Result<Vec<(String, Value)>> {
        check_path(path)?;
        let resp = self.transport.request(&[format!("read {path}")])?;
        tree.apply_values_changes(&resp)
    }

    /// Validate against `tree` (see [`Tree::validate_write`]), write, record the value the
    /// device reports in `tree`, and return it. Nothing is sent if validation fails.
    /// This is the only write entry point the app and CLI use.
    pub fn write_checked(&mut self, tree: &mut Tree, path: &str, value: &Value) -> Result<Value> {
        let v = tree.validate_write(path, value)?;
        let reported = self.write(path, &v)?;
        tree.set_value(path, reported.clone());
        Ok(reported)
    }

    /// Select a preset by name (`write root\app\preset`). The device then changes many
    /// values, so everything under `root\app` (router included) is re-read; returns the changes.
    pub fn select_preset(&mut self, tree: &mut Tree, name: &str) -> Result<Vec<(String, Value)>> {
        tree.validate_preset_select(name)?;
        self.write("root\\app\\preset", &Value::from(name))?;
        self.refresh_changes(tree, "root\\app")
    }

    /// Choose a NAM/IR/drive model by name (`write <plist path>:{"value":"<name>"}`).
    /// UNCONFIRMED for models; modelled on the preset plist. Callers keep it simulator-only.
    pub fn select_model(
        &mut self,
        tree: &mut Tree,
        path: &str,
        name: &str,
    ) -> Result<Vec<(String, Value)>> {
        let name = tree.validate_model_select(path, name)?;
        let reported = self.write(path, &Value::from(name))?;
        tree.set_value(path, reported.clone());
        Ok(vec![(path.to_string(), reported)])
    }

    /// Write a whole new chain (`write root\app\router`) after validating it.
    pub fn set_chain(&mut self, tree: &mut Tree, value: &Value) -> Result<Vec<(String, Value)>> {
        let v = tree.validate_router_write(value)?;
        self.write(crate::chain::ROUTER, &v)?;
        self.confirm_chain(tree)
    }

    /// A write's echo is NOT proof the pedal kept it: the firmware enforces the `fixed` slots
    /// and reverts a router write that moves one while still echoing it as accepted. So read
    /// the router back and record what the device actually holds. The returned change carries
    /// that value; callers compare it with what they asked for.
    pub fn confirm_chain(&mut self, tree: &mut Tree) -> Result<Vec<(String, Value)>> {
        let held = self.read_value(crate::chain::ROUTER)?;
        tree.set_value(crate::chain::ROUTER, held.clone());
        Ok(vec![(crate::chain::ROUTER.to_string(), held)])
    }

    /// Store the current state in the selected preset slot: `write root\app\preset` with the
    /// preset's own name and `"save":"save"` (the shape VoidX builds: `{"value":"<name>","save":"save"}`).
    /// The pedal's reply is not proof, so the preset is read back and must still be the same one.
    pub fn save_preset(&mut self, tree: &Tree) -> Result<()> {
        let current = tree
            .get("root\\app\\preset")
            .map(|n| n.value.clone())
            .unwrap_or(Value::Null);
        let name = current
            .as_str()
            .filter(|n| !n.is_empty())
            .ok_or_else(|| Error::Rejected("no preset is selected".into()))?;
        let line = format!(
            "write root\\app\\preset:{}",
            serde_json::json!({ "value": name, "save": "save" })
        );
        self.transport.request(&[line])?;
        let held = self.read_value("root\\app\\preset")?;
        if held.as_str() != Some(name) {
            return Err(Error::Rejected(format!(
                "the pedal now reports preset {held}, not {name:?}: check the pedal before saving again"
            )));
        }
        Ok(())
    }

    /// Reorder presets: `dmove root\presets:{"index":i,"index2":j}`.
    /// UNCONFIRMED: the real device's reply is unknown. Only the simulator implements it;
    /// callers must refuse it for real hardware.
    pub fn move_preset(&mut self, tree: &mut Tree, from: usize, to: usize) -> Result<()> {
        let n = tree
            .get("root\\presets")
            .and_then(|n| n.value.as_array().map(Vec::len))
            .unwrap_or(0);
        if from >= n || to >= n {
            return Err(Error::Rejected("preset index out of range".into()));
        }
        let line = format!(
            "dmove root\\presets:{}",
            serde_json::json!({"index": from, "index2": to})
        );
        let resp = self.transport.request(&[line])?;
        for l in split_lines(&resp) {
            let (p, json) = split_path_json(l);
            if p == "root\\presets" {
                let v: Value = lenient_json(json.unwrap_or("null"))?;
                if let Some(val) = v.get("value") {
                    tree.set_value("root\\presets", val.clone());
                    return Ok(());
                }
            }
        }
        Err(Error::Protocol("unrecognised dmove reply".into()))
    }

    /// Give the pedal a Wi-Fi network to join: name first, then password. The values are
    /// validated, sent, and never stored, returned or logged. Callers must keep this behind
    /// the hardware write gate (it is simulator-only until confirmed on the pedal).
    pub fn join_wifi(&mut self, ssid: &str, password: &str) -> Result<()> {
        validate_wifi(ssid, password)?;
        self.write(WIFI_SSID, &Value::from(ssid))?;
        self.write(WIFI_PASSWORD, &Value::from(password))?;
        Ok(())
    }

    /// The pedal's Wi-Fi state text (`DISCONNECTED` in the capture; other values unconfirmed).
    pub fn wifi_state(&mut self) -> Result<String> {
        Ok(self
            .read_value(WIFI_STATE)?
            .as_str()
            .unwrap_or("")
            .to_string())
    }

    /// Write a value without validation; returns the value the device reports afterwards.
    /// Prefer [`Client::write_checked`].
    pub fn write(&mut self, path: &str, value: &Value) -> Result<Value> {
        check_path(path)?;
        let line = format!("write {path}:{}", serde_json::json!({ "value": value }));
        let resp = self.transport.request(&[line])?;
        for l in split_lines(&resp) {
            let (p, json) = split_path_json(l);
            if p == path {
                let v: Value = lenient_json(json.unwrap_or("null"))?;
                if let Some(e) = v.get("error") {
                    return Err(Error::Protocol(format!("device error for {path}: {e}")));
                }
                return Ok(v.get("value").cloned().unwrap_or(Value::Null));
            }
        }
        Err(Error::NotFound(path.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SimDevice;

    #[test]
    fn wifi_values_are_checked_before_anything_is_sent() {
        assert!(validate_wifi("Home", "correct horse").is_ok());
        assert!(validate_wifi("Open cafe", "").is_ok());
        for (s, p) in [
            ("", "longenough"),
            (&"x".repeat(33), "longenough"),
            ("Home", "short"),
            ("Home", &"x".repeat(64)),
            ("Ho\nme", "longenough"),
            ("Home", "pass\r\nword1"),
        ] {
            let e = validate_wifi(s, p).unwrap_err().to_string();
            assert!(!e.contains("longenough") && !e.contains("short"), "{e}");
        }
    }

    #[test]
    fn joining_wifi_in_the_simulator_changes_the_state_and_reports_no_values() {
        let mut c = Client::new(
            SimDevice::from_browse(include_str!("../../../tests/fixtures/pro_tree.txt")).unwrap(),
        );
        assert_eq!(c.wifi_state().unwrap(), "DISCONNECTED");
        c.join_wifi("Home", "correct horse").unwrap();
        assert_eq!(c.wifi_state().unwrap(), "CONNECTED");
        assert!(c.join_wifi("Home", "x").is_err());
        let sent = c.into_inner().frames_handled;
        let mut c = Client::new(
            SimDevice::from_browse(include_str!("../../../tests/fixtures/pro_tree.txt")).unwrap(),
        );
        let _ = c.join_wifi("", "");
        assert_eq!(
            c.into_inner().frames_handled,
            0,
            "a rejected join sends nothing ({sent})"
        );
    }

    #[test]
    fn paths_with_control_characters_never_reach_the_transport() {
        let fx = include_str!("../../../tests/fixtures/pro_tree.txt");
        let mut c = Client::new(SimDevice::from_browse(fx).unwrap());
        for p in ["root\r\nwrite root\\sys\\key", "root\0", "a\nb"] {
            assert!(matches!(c.read_value(p), Err(Error::Rejected(_))));
            assert!(matches!(c.browse(p), Err(Error::Rejected(_))));
            assert!(matches!(c.write(p, &Value::Null), Err(Error::Rejected(_))));
        }
        assert_eq!(c.into_inner().frames_handled, 0);
    }

    /// Replies with fixed text whatever it is asked.
    struct Canned(String);
    impl Transport for Canned {
        fn request(&mut self, _lines: &[String]) -> Result<String> {
            Ok(self.0.clone())
        }
    }
    const FX: &str = include_str!("../../../tests/fixtures/pro_tree.txt");

    #[test]
    fn missing_or_error_replies_are_reported() {
        let mut c = Client::new(Canned(String::new()));
        assert!(matches!(c.read_value("root\\x"), Err(Error::NotFound(_))));
        assert!(matches!(
            c.write("root\\x", &Value::Null),
            Err(Error::NotFound(_))
        ));
        let mut c = Client::new(Canned("root\\x:{\"error\":\"nope\"}".into()));
        assert!(matches!(
            c.write("root\\x", &Value::Null),
            Err(Error::Protocol(_))
        ));
    }

    #[test]
    fn saving_needs_a_selected_preset_that_the_pedal_still_reports() {
        let mut tree = Tree::from_browse(FX).unwrap();
        let mut c = Client::new(Canned("root\\app\\preset:{\"value\":\"Other\"}".into()));
        let err = c.save_preset(&tree).unwrap_err().to_string();
        assert!(err.contains("check the pedal"), "{err}");
        tree.set_value("root\\app\\preset", Value::String(String::new()));
        assert!(matches!(c.save_preset(&tree), Err(Error::Rejected(_))));
    }

    #[test]
    fn move_preset_validates_range_and_reply() {
        let mut tree = Tree::from_browse(FX).unwrap();
        let mut c = Client::new(Canned(String::new()));
        assert!(matches!(
            c.move_preset(&mut tree, 0, 10_000),
            Err(Error::Rejected(_))
        ));
        assert!(matches!(
            c.move_preset(&mut tree, 0, 1),
            Err(Error::Protocol(_))
        ));
    }
}
