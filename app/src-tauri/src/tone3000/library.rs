//! The local library of downloaded models and IRs.

use super::*;
#[derive(Serialize, Debug, PartialEq)]
pub struct LibraryItem {
    /// `models/<file>`, `irs/<file>` or, in a folder, `models/<folder>/<file>`: what to pass to `tone3000_library_delete`.
    pub id: String,
    pub kind: String,
    /// The folder it sits in (one level, inside `models` or `irs`); empty when it is not in one.
    pub folder: String,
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
    for (dir, ext) in [("models", "nam"), ("irs", "wav")] {
        let root = lib.join(dir);
        scan_folder(&root, dir, ext, "", &mut out);
        let Ok(rd) = std::fs::read_dir(&root) else {
            continue;
        };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if e.path().is_dir() && !name.starts_with('.') {
                scan_folder(&e.path(), dir, ext, &name, &mut out);
            }
        }
    }
    out.sort_by(|a, b| {
        a.kind
            .cmp(&b.kind)
            .then(a.folder.to_lowercase().cmp(&b.folder.to_lowercase()))
            .then(a.file.to_lowercase().cmp(&b.file.to_lowercase()))
    });
    out
}

fn scan_folder(path: &Path, dir: &str, ext: &str, folder: &str, out: &mut Vec<LibraryItem>) {
    let Ok(rd) = std::fs::read_dir(path) else {
        return;
    };
    for e in rd.flatten() {
        let p = e.path();
        let is_ext = p
            .extension()
            .and_then(|x| x.to_str())
            .is_some_and(|x| x.eq_ignore_ascii_case(ext));
        if !is_ext || !p.is_file() {
            continue;
        }
        let Some(file) = p.file_name().and_then(|f| f.to_str()).map(String::from) else {
            continue;
        };
        if file.starts_with('.') {
            continue;
        }
        let meta = std::fs::read(sidecar(&p))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok());
        out.push(LibraryItem {
            id: id_of(dir, folder, &file),
            kind: dir.into(),
            folder: folder.into(),
            bytes: e.metadata().map(|m| m.len()).unwrap_or(0),
            file,
            meta,
        });
    }
}

/// `<file>.json` next to a library file: where its TONE3000 details are kept.
fn sidecar(p: &Path) -> PathBuf {
    let mut s = p.as_os_str().to_owned();
    s.push(".json");
    PathBuf::from(s)
}

fn id_of(dir: &str, folder: &str, file: &str) -> String {
    if folder.is_empty() {
        format!("{dir}/{file}")
    } else {
        format!("{dir}/{folder}/{file}")
    }
}

/// A folder name made safe to use on disk; `None` when nothing usable is left (empty, `.`, `..`, hidden).
pub(super) fn folder_name(name: &str) -> Option<String> {
    let raw = name.trim();
    if raw.is_empty() || raw.starts_with('.') {
        return None;
    }
    let n = sanitize(raw).trim().to_string();
    (!n.is_empty() && n.chars().count() <= 80).then_some(n)
}

/// Resolve a library id to a path, refusing anything that is not `models/[<folder>/]<name>.nam` or
/// `irs/[<folder>/]<name>.wav`.
pub(super) fn library_path(lib: &Path, id: &str) -> Option<PathBuf> {
    let parts: Vec<&str> = id.split('/').collect();
    let (dir, folder, file) = match parts.as_slice() {
        [d, f] => (*d, "", *f),
        [d, fo, f] => (*d, *fo, *f),
        _ => return None,
    };
    let ext = match dir {
        "models" => "nam",
        "irs" => "wav",
        _ => return None,
    };
    let safe = |n: &str| !n.is_empty() && !n.contains(['/', '\\']) && !n.starts_with('.');
    let ok = safe(file)
        && (parts.len() == 2 || safe(folder))
        && file.to_ascii_lowercase().ends_with(&format!(".{ext}"));
    ok.then(|| {
        let mut p = lib.join(dir);
        if !folder.is_empty() {
            p.push(folder);
        }
        p.join(file)
    })
}

/// Move a library file into `folder` (created when new; empty puts it back at the top) and return its new item. The
/// TONE3000 details file goes with it, a name already taken in the target gets " (2)" …, and a folder left empty is removed.
pub(super) fn move_in(lib: &Path, id: &str, folder: &str) -> Result<LibraryItem, String> {
    let from = library_path(lib, id).ok_or("Not a library file.")?;
    if !from.is_file() {
        return Err("That file is no longer in the library.".into());
    }
    let dir = id.split('/').next().unwrap_or("");
    let old_folder = if id.split('/').count() == 3 {
        id.split('/').nth(1).unwrap_or("")
    } else {
        ""
    };
    let folder = if folder.trim().is_empty() {
        String::new()
    } else {
        folder_name(folder).ok_or("That is not a usable folder name.")?
    };
    if folder == old_folder {
        let file = from
            .file_name()
            .and_then(|f| f.to_str())
            .unwrap_or("")
            .to_string();
        let bytes = std::fs::metadata(&from).map(|m| m.len()).unwrap_or(0);
        let meta = std::fs::read(sidecar(&from))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok());
        return Ok(LibraryItem {
            id: id.into(),
            kind: dir.into(),
            folder,
            file,
            bytes,
            meta,
        });
    }
    let mut target = lib.join(dir);
    if !folder.is_empty() {
        target.push(&folder);
    }
    std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    let name = from
        .file_name()
        .and_then(|f| f.to_str())
        .unwrap_or("")
        .to_string();
    let (stem, ext) = name.rsplit_once('.').unwrap_or((&name, ""));
    let mut file = name.clone();
    let mut k = 2;
    while target.join(&file).exists() {
        file = format!("{stem} ({k}).{ext}");
        k += 1;
    }
    let to = target.join(&file);
    std::fs::rename(&from, &to).map_err(|e| e.to_string())?;
    let (side_from, side_to) = (sidecar(&from), sidecar(&to));
    if side_from.exists() {
        let _ = std::fs::rename(&side_from, &side_to);
    }
    if !old_folder.is_empty() {
        // Only succeeds when nothing else is in there.
        let _ = std::fs::remove_dir(lib.join(dir).join(old_folder));
    }
    let bytes = std::fs::metadata(&to).map(|m| m.len()).unwrap_or(0);
    let meta = std::fs::read(&side_to)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok());
    Ok(LibraryItem {
        id: id_of(dir, &folder, &file),
        kind: dir.into(),
        folder,
        file,
        bytes,
        meta,
    })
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
        folder: String::new(),
        file,
        bytes: size,
        meta: Some(meta),
    })
}

/// A file the import left out, and why.
#[derive(Serialize, Debug, PartialEq)]
pub struct Skipped {
    pub file: String,
    pub reason: String,
}

/// What a bulk import did: the files now in the library, and the ones it left out.
#[derive(Serialize, Debug, Default, PartialEq)]
pub struct ImportReport {
    pub added: Vec<LibraryItem>,
    pub skipped: Vec<Skipped>,
}

/// Most entries looked at in one zip, and most bytes taken out of one (a zip can claim far more than it holds).
const ZIP_MAX_ENTRIES: usize = 20_000;
const ZIP_MAX_TOTAL: u64 = 1 << 30;

/// Copy the chosen files into the library, sorted by extension: `.nam` into `models`, `.wav` into `irs`, and the
/// `.nam` and `.wav` files inside a `.zip` the same way, whatever folders they sit in (other files in a zip, such as
/// readmes and images, are ignored). Anything else, a file whose content does not match its extension, or one over the
/// size cap is skipped with a reason. A name that is already taken gets " (2)", " (3)" … so nothing in the library
/// is overwritten.
pub(super) fn import_files_in(lib: &Path, paths: &[PathBuf]) -> ImportReport {
    let mut report = ImportReport::default();
    for p in paths {
        let file = p
            .file_name()
            .and_then(|f| f.to_str())
            .unwrap_or("?")
            .to_string();
        let ext = p
            .extension()
            .and_then(|x| x.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext == "zip" {
            import_zip(lib, p, &file, &mut report);
            continue;
        }
        let skip = |reason: &str| Skipped {
            file: file.clone(),
            reason: reason.into(),
        };
        let Some((dir, ext)) = kind_dir(&ext) else {
            report.skipped.push(skip(
                "Only .nam models, .wav IRs and .zip files of them can be imported.",
            ));
            continue;
        };
        match import_one(lib, p, dir, ext) {
            Ok(item) => report.added.push(item),
            Err(reason) => report.skipped.push(skip(&reason)),
        }
    }
    report
}

/// Library folder and extension for a lower-case file extension.
fn kind_dir(ext: &str) -> Option<(&'static str, &'static str)> {
    match ext {
        "nam" => Some(("models", "nam")),
        "wav" => Some(("irs", "wav")),
        _ => None,
    }
}

/// How many zips inside zips are opened (a pack of packs); deeper ones are reported, not opened.
const ZIP_MAX_DEPTH: usize = 3;

/// What one import may take out of all the zips it opens, however they nest.
struct ZipBudget {
    bytes: u64,
    entries: usize,
}

fn import_zip(lib: &Path, path: &Path, zip_name: &str, report: &mut ImportReport) {
    let skip = |report: &mut ImportReport, file: &str, reason: &str| {
        report.skipped.push(Skipped {
            file: file.into(),
            reason: reason.into(),
        })
    };
    let opened = std::fs::File::open(path)
        .map_err(|e| e.to_string())
        .and_then(|f| zip::ZipArchive::new(f).map_err(|e| e.to_string()));
    match opened {
        Ok(a) => {
            let mut budget = ZipBudget {
                bytes: 0,
                entries: 0,
            };
            let pack = zip_name.rsplit_once('.').map_or(zip_name, |(s, _)| s);
            import_archive(lib, a, zip_name, pack, 0, &mut budget, report);
        }
        Err(_) => skip(report, zip_name, "Not a readable zip file."),
    }
}

/// Take the `.nam` and `.wav` files out of one open archive, and open the `.zip` files inside it (up to
/// [`ZIP_MAX_DEPTH`] deep). `label` names the archive in reports ("outer.zip › inner.zip").
fn import_archive<R: Read + std::io::Seek>(
    lib: &Path,
    mut archive: zip::ZipArchive<R>,
    label: &str,
    pack: &str,
    depth: usize,
    budget: &mut ZipBudget,
    report: &mut ImportReport,
) {
    let skip = |report: &mut ImportReport, file: &str, reason: &str| {
        report.skipped.push(Skipped {
            file: file.into(),
            reason: reason.into(),
        })
    };
    let mut found = false; // a model, an IR or a zip was in here, whether or not it could be taken
    for i in 0..archive.len() {
        budget.entries += 1;
        if budget.entries > ZIP_MAX_ENTRIES {
            skip(
                report,
                label,
                "Too many files in this zip; the rest was left out.",
            );
            return;
        }
        let Ok(mut entry) = archive.by_index(i) else {
            continue;
        };
        if !entry.is_file() {
            continue;
        }
        // Only the last part of the entry's name is used: a folder in the zip, or a `..`, never reaches the disk.
        let entry_path = entry
            .name()
            .map(|n| n.replace('\\', "/"))
            .unwrap_or_default();
        let name = entry_path.rsplit('/').next().unwrap_or("").to_string();
        if name.is_empty() || name.starts_with("._") || entry_path.starts_with("__MACOSX/") {
            continue;
        }
        let ext = name
            .rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .unwrap_or_default();
        let is_zip = ext == "zip";
        let kind = kind_dir(&ext);
        if kind.is_none() && !is_zip {
            continue;
        }
        found = true;
        let what = format!("{label}: {name}");
        if entry.encrypted() {
            skip(report, &what, "Password protected.");
            continue;
        }
        if entry.size() > MAX_DOWNLOAD_BYTES {
            skip(report, &what, "Larger than 64 MB.");
            continue;
        }
        budget.bytes += entry.size();
        if budget.bytes > ZIP_MAX_TOTAL {
            skip(
                report,
                label,
                "Too much data in this zip; the rest was left out.",
            );
            return;
        }
        let mut data = Vec::new();
        let read = (&mut entry)
            .take(MAX_DOWNLOAD_BYTES + 1)
            .read_to_end(&mut data);
        if read.is_err() || data.len() as u64 > MAX_DOWNLOAD_BYTES {
            skip(report, &what, "Could not read it from the zip.");
            continue;
        }
        if is_zip {
            if depth + 1 >= ZIP_MAX_DEPTH {
                skip(report, &what, "Zips are nested too deeply to open.");
                continue;
            }
            match zip::ZipArchive::new(std::io::Cursor::new(data)) {
                Ok(inner) => import_archive(
                    lib,
                    inner,
                    &format!("{label} › {name}"),
                    name.rsplit_once('.').map_or(&name, |(s, _)| s),
                    depth + 1,
                    budget,
                    report,
                ),
                Err(_) => skip(report, &what, "Not a readable zip file."),
            }
            continue;
        }
        let Some((dir, ext)) = kind else { continue };
        let stem = name.rsplit_once('.').map(|(s, _)| s).unwrap_or(&name);
        // The folder the file sat in inside the zip, or the zip's own name when it was at the top.
        let sub = entry_path
            .rsplit('/')
            .nth(1)
            .and_then(folder_name)
            .or_else(|| folder_name(pack))
            .unwrap_or_default();
        match place(
            lib,
            dir,
            &sub,
            ext,
            stem,
            &data[..data.len().min(16)],
            |to| std::fs::write(to, &data),
        ) {
            Ok(item) => report.added.push(item),
            Err(reason) => skip(report, &what, &reason),
        }
    }
    if !found {
        skip(
            report,
            label,
            "No .nam models or .wav IRs in this zip (presets go in through the Library).",
        );
    }
}

fn import_one(lib: &Path, src: &Path, dir: &str, ext: &str) -> Result<LibraryItem, String> {
    let meta = std::fs::metadata(src).map_err(|_| "Could not read the file.".to_string())?;
    if !meta.is_file() {
        return Err("Not a file.".into());
    }
    if meta.len() > MAX_DOWNLOAD_BYTES {
        return Err("Larger than 64 MB.".into());
    }
    let mut head = [0u8; 16];
    let n = std::fs::File::open(src)
        .and_then(|mut f| f.read(&mut head))
        .map_err(|_| "Could not read the file.".to_string())?;
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("imported");
    place(lib, dir, "", ext, stem, &head[..n], |to| {
        std::fs::copy(src, to).map(|_| ())
    })
}

/// Put a file into the library folder `dir` as `<stem>.<ext>` (made safe, and unique with " (2)" …) if its first bytes
/// look like `ext`; `write` puts the content at the path it is given.
fn place(
    lib: &Path,
    dir: &str,
    sub: &str,
    ext: &str,
    stem: &str,
    head: &[u8],
    write: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<LibraryItem, String> {
    if !looks_like(ext, head) {
        return Err(format!("Not a valid .{ext} file."));
    }
    let stem = sanitize(stem);
    let mut folder = lib.join(dir);
    if !sub.is_empty() {
        folder.push(sub);
    }
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    // Write to a hidden part file first, then claim the final name without overwriting (`hard_link` fails if it exists).
    let tmp = folder.join(format!(".{stem}.import.part"));
    write(&tmp).map_err(|e| e.to_string())?;
    let bytes = std::fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
    let mut file = format!("{stem}.{ext}");
    let mut k = 2;
    loop {
        match std::fs::hard_link(&tmp, folder.join(&file)) {
            Ok(()) => break,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                file = format!("{stem} ({k}).{ext}");
                k += 1;
            }
            Err(_) => {
                // No hard links on this file system: rename, after checking the name is free.
                while folder.join(&file).exists() {
                    file = format!("{stem} ({k}).{ext}");
                    k += 1;
                }
                std::fs::rename(&tmp, folder.join(&file)).map_err(|e| e.to_string())?;
                return Ok(item_for(dir, sub, file, bytes));
            }
        }
    }
    let _ = std::fs::remove_file(&tmp);
    Ok(item_for(dir, sub, file, bytes))
}

/// Put model bytes read back from the pedal into the library as `<name>.nam` in `folder` (a name already taken gets " (2)" …).
pub(super) fn add_model_bytes(
    lib: &Path,
    folder: &str,
    name: &str,
    bytes: &[u8],
) -> Result<LibraryItem, String> {
    let sub = folder_name(folder).unwrap_or_default();
    place(
        lib,
        "models",
        &sub,
        "nam",
        name,
        &bytes[..bytes.len().min(16)],
        |to| std::fs::write(to, bytes),
    )
}

fn item_for(dir: &str, sub: &str, file: String, bytes: u64) -> LibraryItem {
    LibraryItem {
        id: id_of(dir, sub, &file),
        kind: dir.into(),
        folder: sub.into(),
        file,
        bytes,
        meta: None,
    }
}
