//! TONE3000 web API client (one shared agent; the bearer token only goes to tone3000.com over https).

use super::*;
pub(super) struct Http {
    pub(super) api: String,
    pub(super) agent: ureq::Agent,
}

impl Http {
    pub(super) fn new(api: &str) -> Self {
        let cfg = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(60)))
            .http_status_as_error(false)
            .build();
        Http {
            api: api.trim_end_matches('/').to_string(),
            agent: cfg.into(),
        }
    }

    pub(super) fn json(resp: &mut ureq::http::Response<ureq::Body>) -> (u16, Value) {
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    pub(super) fn error_text(status: u16, body: &Value) -> String {
        let msg = body
            .get("error_description")
            .or_else(|| body.get("message"))
            .or_else(|| body.get("error"))
            .and_then(Value::as_str);
        match msg {
            Some(m) => format!("TONE3000 said: {m}"),
            None => format!("TONE3000 returned HTTP {status}"),
        }
    }

    pub(super) fn token(&self, form: &[(&str, &str)]) -> Result<Session, String> {
        let mut r = self
            .agent
            .post(&format!("{}/oauth/token", self.api))
            .send_form(form.iter().copied())
            .map_err(|e| format!("Could not reach TONE3000: {e}"))?;
        let (status, body) = Self::json(&mut r);
        if status != 200 {
            if body.get("error").and_then(Value::as_str) == Some("invalid_grant") {
                return Err("invalid_grant".into());
            }
            return Err(Self::error_text(status, &body));
        }
        let s = |k: &str| body.get(k).and_then(Value::as_str).map(String::from);
        Ok(Session {
            access_token: s("access_token").ok_or("TONE3000 sent no access token")?,
            refresh_token: s("refresh_token").unwrap_or_default(),
            expires_at: now()
                + body
                    .get("expires_in")
                    .and_then(Value::as_u64)
                    .unwrap_or(3600),
            user: Value::Null,
        })
    }

    pub(super) fn get(&self, token: &str, path_and_query: &str) -> Result<Value, String> {
        let mut r = self
            .agent
            .get(&format!("{}{}", self.api, path_and_query))
            .header("Authorization", &format!("Bearer {token}"))
            .call()
            .map_err(|e| format!("Could not reach TONE3000: {e}"))?;
        let (status, body) = Self::json(&mut r);
        match status {
            200 => Ok(body),
            401 => Err("Your TONE3000 session ended. Sign in again.".into()),
            404 => Err("TONE3000 does not have that (it may be private or deleted).".into()),
            429 => Err("TONE3000 is rate limiting this app. Try again in a minute.".into()),
            _ => Err(Self::error_text(status, &body)),
        }
    }

    /// Every model of a tone (pages of up to 100).
    pub(super) fn models(&self, token: &str, tone_id: u64) -> Result<Vec<Value>, String> {
        let mut out = Vec::new();
        for page in 1..=20 {
            let body = self.get(
                token,
                &format!("/models?tone_id={tone_id}&page={page}&page_size=100"),
            )?;
            if let Some(a) = body.get("data").and_then(Value::as_array) {
                out.extend(a.iter().cloned());
            }
            if page >= body.get("total_pages").and_then(Value::as_u64).unwrap_or(1) {
                break;
            }
        }
        Ok(out)
    }

    /// Download a model file into `dest`, a piece at a time (the file never sits in memory whole). The bearer
    /// token only goes to tone3000.com, and only over https. A failed or oversized download leaves nothing at
    /// `dest`. Returns the number of bytes saved.
    pub(super) fn download_to(&self, token: &str, url: &str, dest: &Path) -> Result<u64, String> {
        // Plain http is only accepted for the loopback stand-in the tests use.
        let loopback = self.api.starts_with("http://127.0.0.1") && origin(url) == origin(&self.api);
        if !(url.starts_with("https://") || loopback) {
            return Err("TONE3000 gave a download link that is not https.".into());
        }
        let ours = matches!(
            origin(url),
            "https://www.tone3000.com" | "https://tone3000.com"
        );
        let mut req = self.agent.get(url);
        if ours || loopback {
            req = req.header("Authorization", &format!("Bearer {token}"));
        }
        let mut r = req.call().map_err(|e| format!("Download failed: {e}"))?;
        let status = r.status().as_u16();
        if status != 200 {
            return Err(format!("Download failed (HTTP {status})."));
        }
        let saved = (|| {
            let mut out = std::fs::File::create(dest).map_err(|e| e.to_string())?;
            let n = std::io::copy(
                &mut r.body_mut().as_reader().take(MAX_DOWNLOAD_BYTES + 1),
                &mut out,
            )
            .map_err(|e| format!("Download failed: {e}"))?;
            if n > MAX_DOWNLOAD_BYTES {
                return Err("That file is larger than 64 MB, so it was not saved.".to_string());
            }
            Ok(n)
        })();
        if saved.is_err() {
            let _ = std::fs::remove_file(dest);
        }
        saved
    }
}
