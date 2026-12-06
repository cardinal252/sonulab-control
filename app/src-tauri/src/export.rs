//! Saving a backup or export the user chose (`save_export`).

use super::*;

/// The largest file `save_export` writes (a backup of every preset is a few MB).
pub(crate) const MAX_EXPORT_BYTES: usize = 100_000_000;

/// A file name that is safe to create in a folder: no separators or control characters, no leading dots, bounded
/// length, `.json` kept. Returns `None` when nothing usable is left.
pub(crate) fn export_file_name(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.').trim();
    if cleaned.is_empty() {
        return None;
    }
    Some(cleaned.chars().take(120).collect())
}

#[cfg_attr(desktop, allow(dead_code))]
/// Create `dir/name` without overwriting anything: "name.json", then "name (2).json", "name (3).json" ...
pub(crate) fn create_unique(
    dir: &std::path::Path,
    name: &str,
    bytes: &[u8],
) -> Result<std::path::PathBuf, String> {
    use std::io::Write;
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for n in 1..1000 {
        let file = if n == 1 {
            name.to_string()
        } else {
            format!("{stem} ({n}){ext}")
        };
        let path = dir.join(&file);
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut f) => {
                f.write_all(bytes).map_err(|e| e.to_string())?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Too many files with that name.".into())
}

/// The checks before anything is asked or written: the size cap and a usable file name (returned cleaned).
pub(crate) fn export_request(file_name: &str, contents: &str) -> Result<String, String> {
    if contents.len() > MAX_EXPORT_BYTES {
        return Err("That file is too large to save.".into());
    }
    export_file_name(file_name).ok_or_else(|| "That is not a usable file name.".to_string())
}

/// Write `contents` where the dialog said (nothing when the user cancelled); resolves to the path.
#[cfg_attr(not(desktop), allow(dead_code))]
pub(crate) fn write_chosen(
    chosen: Option<std::path::PathBuf>,
    contents: &str,
) -> Result<Option<String>, String> {
    let Some(path) = chosen else {
        return Ok(None);
    };
    std::fs::write(&path, contents.as_bytes()).map_err(|e| e.to_string())?;
    Ok(Some(path.display().to_string()))
}

/// What the Save dialog came back with: the chosen path, or `None` when the user cancelled.
type Picked = Result<Option<std::path::PathBuf>, String>;

/// The system "Save as" dialog, starting in Downloads with `name`.
#[cfg(desktop)]
async fn pick_save_path<R: Runtime>(app: &AppHandle<R>, name: String) -> Picked {
    // coverage: opens a real system dialog.
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = std::sync::mpsc::channel();
    let file = app.dialog().file();
    let mut dialog = file.set_file_name(name).add_filter("JSON", &["json"]);
    if let Ok(dir) = app.path().download_dir() {
        dialog = dialog.set_directory(dir);
    }
    dialog.save_file(move |p| drop(tx.send(p)));
    picked(rx).await
}

/// Wait for the dialog's answer on `rx` (off the async runtime) and turn it into a path.
#[cfg(desktop)]
pub(crate) async fn picked(
    rx: std::sync::mpsc::Receiver<Option<tauri_plugin_dialog::FilePath>>,
) -> Picked {
    let chosen = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    chosen
        .map(|c| c.into_path().map_err(|e| e.to_string()))
        .transpose()
}

/// The request checks, then `pick` (the dialog; given the cleaned file name) and the write.
#[cfg_attr(not(desktop), allow(dead_code))]
pub(crate) async fn save_with<Fut>(
    file_name: &str,
    contents: &str,
    pick: impl FnOnce(String) -> Fut,
) -> Result<Option<String>, String>
where
    Fut: std::future::Future<Output = Picked>,
{
    let name = export_request(file_name, contents)?;
    write_chosen(pick(name).await?, contents)
}

/// Save a text file the user asked for (a preset snapshot or backup). On desktop the system "Save as" dialog asks where,
/// starting in Downloads with `file_name`; the path comes from the dialog here in Rust, never from the page. Resolves to the
/// chosen path, or `None` when the user cancelled. Phones and tablets have no such dialog here: the file goes into Downloads
/// (or the documents folder), never overwriting.
#[tauri::command]
pub async fn save_export<R: Runtime>(
    app: AppHandle<R>,
    file_name: String,
    contents: String,
) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        save_with(&file_name, &contents, |name| pick_save_path(&app, name)).await
    }
    #[cfg(not(desktop))]
    {
        let name = export_request(&file_name, &contents)?;
        let dir = app
            .path()
            .download_dir()
            .or_else(|_| app.path().document_dir())
            .or_else(|_| app.path().app_data_dir())
            .map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        create_unique(&dir, &name, contents.as_bytes()).map(|p| Some(p.display().to_string()))
    }
}
