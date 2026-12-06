//! The local library of downloaded models and IRs.

use super::*;
#[derive(Serialize, Debug, PartialEq)]
pub struct LibraryItem {
    /// `models/<file>` or `irs/<file>`: what to pass to `tone3000_library_delete`.
    pub id: String,
    pub kind: String,
    pub file: String,
    pub bytes: u64,
    /// Where it came from (tone, creator, licence); `None` for a file the user dropped in themselves.
    pub meta: Option<Value>,
}

pub(super) fn library_dir(base: &Path) -> PathBuf {
    base.join("library")
}

pub(super) fn list_library(lib: &Path) -> Vec<LibraryItem> {
    let mut out = Vec::new();
    for (dir, exts) in [("models", &["nam"][..]), ("irs", &["wav"][..])] {
        let Ok(rd) = std::fs::read_dir(lib.join(dir)) else {
            continue;
        };
        for e in rd.flatten() {
            let p = e.path();
            let ext = p
                .extension()
                .and_then(|x| x.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !exts.contains(&ext.as_str()) {
                continue;
            }
            let Some(file) = p.file_name().and_then(|f| f.to_str()).map(String::from) else {
                continue;
            };
            let meta = std::fs::read(p.with_extension(format!("{ext}.json")))
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok());
            out.push(LibraryItem {
                id: format!("{dir}/{file}"),
                kind: dir.into(),
                bytes: e.metadata().map(|m| m.len()).unwrap_or(0),
                file,
                meta,
            });
        }
    }
    out.sort_by(|a, b| {
        a.kind
            .cmp(&b.kind)
            .then(a.file.to_lowercase().cmp(&b.file.to_lowercase()))
    });
    out
}

/// Resolve a library id to a path, refusing anything that is not `models/<name>.nam` or `irs/<name>.wav`.
pub(super) fn library_path(lib: &Path, id: &str) -> Option<PathBuf> {
    let (dir, file) = id.split_once('/')?;
    let ext = match dir {
        "models" => "nam",
        "irs" => "wav",
        _ => return None,
    };
    let ok = !file.is_empty()
        && !file.contains(['/', '\\'])
        && !file.starts_with('.')
        && file != ".."
        && file.to_ascii_lowercase().ends_with(&format!(".{ext}"));
    ok.then(|| lib.join(dir).join(file))
}

/// Download one model of a tone into the library and return its item.
#[cfg(test)]
pub(super) fn save_model(
    http: &Http,
    token: &str,
    lib: &Path,
    tone_id: u64,
    model_id: u64,
) -> Result<LibraryItem, String> {
    save_model_from(http, token, lib, tone_id, model_id, None)
}

/// [`save_model`], using the tone and its models the screen already fetched when it has them (saves a
/// request for the tone and one for every page of its models).
pub(super) fn save_model_from(
    http: &Http,
    token: &str,
    lib: &Path,
    tone_id: u64,
    model_id: u64,
    known: Option<Selection>,
) -> Result<LibraryItem, String> {
    let (tone, known_models) = match known {
        Some(k) => (k.tone, Some(k.models)),
        None => (http.get(token, &format!("/tones/{tone_id}"))?, None),
    };
    let format = tone.get("format").and_then(Value::as_str).unwrap_or("nam");
    let (dir, ext) = kind_of(format).ok_or_else(|| {
        format!("The pedal cannot use the “{format}” format; only NAM models and IRs.")
    })?;
    let models = match known_models {
        Some(m) => m,
        None => http.models(token, tone_id)?,
    };
    let model = models
        .iter()
        .find(|m| m.get("id").and_then(Value::as_u64) == Some(model_id))
        .ok_or("That model is not part of this tone.")?;
    let url = model
        .get("model_url")
        .and_then(Value::as_str)
        .ok_or("TONE3000 sent no download link for that model.")?;
    let title = tone.get("title").and_then(Value::as_str).unwrap_or("tone");
    let mname = model.get("name").and_then(Value::as_str).unwrap_or("");
    let stem = if mname.is_empty() || mname == title {
        sanitize(title)
    } else {
        sanitize(&format!("{title} - {mname}"))
    };
    let file = format!("{stem} [{model_id}].{ext}");
    let folder = lib.join(dir);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = folder.join(&file);
    let tmp = folder.join(format!(".{file}.part"));
    let size = http.download_to(token, url, &tmp)?;
    let mut head = [0u8; 16];
    let got = std::fs::File::open(&tmp)
        .and_then(|mut f| f.read(&mut head))
        .map_err(|e| e.to_string());
    if !got.as_ref().is_ok_and(|n| looks_like(ext, &head[..*n])) {
        let _ = std::fs::remove_file(&tmp);
        got?;
        return Err(format!(
            "What TONE3000 sent is not a .{ext} file, so it was not saved."
        ));
    }
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    let user = tone.get("user").cloned().unwrap_or(Value::Null);
    let meta = json!({
        "tone_id": tone_id, "model_id": model_id, "title": title, "model_name": mname,
        "format": format, "gear": tone.get("gear"), "license": tone.get("license"),
        "size": model.get("size"), "architecture": model.get("architecture"),
        "creator": user.get("display_name").filter(|v| !v.is_null()).or_else(|| user.get("username")),
        "creator_url": user.get("url"), "tone_url": tone.get("url"), "downloaded_at": now(),
    });
    let _ = std::fs::write(
        path.with_extension(format!("{ext}.json")),
        serde_json::to_vec_pretty(&meta).unwrap_or_default(),
    );
    Ok(LibraryItem {
        id: format!("{dir}/{file}"),
        kind: dir.into(),
        file,
        bytes: size,
        meta: Some(meta),
    })
}
