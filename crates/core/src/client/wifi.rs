//! Joining a Wi-Fi network and reading its state.

use super::*;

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

impl<T: Transport> Client<T> {
    /// Give the pedal a Wi-Fi network to join: name first, then password. The values are
    /// validated, sent, and never stored, returned or logged. Callers must keep this behind
    /// the hardware write gate (it is simulator-only until confirmed on the pedal).
    pub fn join_wifi(&mut self, ssid: &str, password: &str) -> Result<()> {
        validate_wifi(ssid, password)?;
        self.write(WIFI_SSID, &Value::from(ssid))?;
        self.write(WIFI_PASSWORD, &Value::from(password))?;
        Ok(())
    }

    /// The network name the pedal last joined (empty when none). Read-only; never log it.
    pub fn wifi_ssid(&mut self) -> Result<String> {
        Ok(self
            .read_value(WIFI_SSID)?
            .as_str()
            .unwrap_or("")
            .to_string())
    }

    /// The pedal's Wi-Fi state text (`DISCONNECTED` in the capture; other values unconfirmed).
    pub fn wifi_state(&mut self) -> Result<String> {
        Ok(self
            .read_value(WIFI_STATE)?
            .as_str()
            .unwrap_or("")
            .to_string())
    }
}
