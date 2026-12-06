use crate::error::{Error, Result};
use crate::frame::{lenient_json, split_lines, split_path_json};
use crate::node::Tree;
use serde_json::Value;

mod controllers;
mod ir;
mod presets;
mod wifi;

pub use controllers::{ControllerLink, MidiMessage};
#[cfg(test)]
use presets::delete_line;
pub use presets::preset_names;
pub use wifi::{validate_wifi, WIFI_PASSWORD, WIFI_SSID, WIFI_STATE};

/// How long `store_preset` waits for the pedal to finish storing: this many looks, this far apart.
const STORE_POLLS: u32 = 20;
#[cfg(not(test))]
const STORE_POLL_EVERY: std::time::Duration = std::time::Duration::from_millis(250);
/// Tests that make the pedal never finish would otherwise wait the full five seconds.
#[cfg(test)]
const STORE_POLL_EVERY: std::time::Duration = std::time::Duration::from_millis(1);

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

    /// Send one request line and return the raw reply. Only for read-only diagnostics such as
    /// `stompctl timing`; it does not check the verb, so callers must pass `read` or `browse`.
    pub fn request_raw(&mut self, line: &str) -> Result<String> {
        if !(line.starts_with("read ") || line.starts_with("browse ")) {
            return Err(Error::Rejected(
                "only read and browse may be sent raw".into(),
            ));
        }
        check_path(line)?;
        self.transport.request(&[line.to_string()])
    }

    /// Send the read-only `list` verb (what VoidX's strings suggest is "changes since the last
    /// poll"), optionally with a numeric argument, and return the raw reply. For probing the
    /// pedal only: the reply format is unknown, so nothing in the app depends on it.
    pub fn list_raw(&mut self, arg: Option<u64>) -> Result<String> {
        let line = match arg {
            Some(n) => format!("list {n}"),
            None => "list".to_string(),
        };
        self.transport.request(&[line])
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
mod tests;
