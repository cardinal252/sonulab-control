//! Firmware check: read the vendor's product page and say whether the pedal's firmware is the newest listed.
//! Read-only and needs no pedal connection (the version comes from the UI). It never downloads firmware and never
//! writes to the pedal; the result carries the vendor's own download link for the user to open.

use serde::Serialize;
use std::time::Duration;
use stomp_core::firmware::{self, Model, Outcome};

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum FirmwareCheck {
    UpToDate {
        latest: String,
    },
    Newer {
        latest: String,
        url: String,
    },
    Ahead {
        latest: String,
    },
    /// The page could not be read as a list of versions, or the pedal's version is not `x.y.z`.
    Unknown,
}

use crate::session::{note_link, with_session, Session};
use std::io::Read;
use std::sync::Mutex;
use stomp_core::policy::{hardware_write_allowed, WriteKind};
use tauri::{AppHandle, Emitter, Runtime, State};

/// The firmware file the user chose, kept here (never sent to the page) until it is installed or another is chosen.
#[derive(Default)]
pub struct FirmwareState(Mutex<Option<(String, Vec<u8>)>>);

/// What the page is told about the chosen file.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct FirmwareFile {
    pub name: String,
    pub size: usize,
}

/// The firmware image in a chosen file: the file itself, or the one `.upd` inside the vendor's zip. Refuses anything
/// that is not an ELF image of a sane size (`check_image`), a zip with no or several `.upd` files, and a zip entry that
/// is too big, before it is read whole.
pub(crate) fn image_from_file(name: &str, bytes: Vec<u8>) -> Result<(String, Vec<u8>), String> {
    use stomp_core::client::firmware_update::{check_image, MAX_IMAGE};
    if !bytes.starts_with(b"PK") {
        check_image(&bytes).map_err(|e| e.to_string())?;
        return Ok((name.to_string(), bytes));
    }
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|_| "That zip file could not be read.".to_string())?;
    let upds: Vec<usize> = (0..zip.len())
        .filter(|&i| {
            zip.by_index_raw(i).is_ok_and(|f| {
                f.is_file()
                    && f.name()
                        .is_ok_and(|n| n.to_ascii_lowercase().ends_with(".upd"))
            })
        })
        .collect();
    let [one] = upds[..] else {
        return Err(if upds.is_empty() {
            "That zip has no .upd firmware file in it.".into()
        } else {
            "That zip has more than one .upd file; unzip it and choose the one you want.".into()
        });
    };
    let f = zip.by_index(one).map_err(|e| e.to_string())?;
    if f.size() > MAX_IMAGE as u64 {
        return Err("The firmware file inside the zip is too big.".into());
    }
    let full = f.name().map(|n| n.into_owned()).unwrap_or_default();
    let inner = std::path::Path::new(&full)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("firmware.upd")
        .to_string();
    let mut out = Vec::new();
    f.take(MAX_IMAGE as u64 + 1)
        .read_to_end(&mut out)
        .map_err(|e| e.to_string())?;
    check_image(&out).map_err(|e| e.to_string())?;
    Ok((inner, out))
}

/// Install `image` on the connected pedal, which must be in update mode. Goes through the same hardware gate as every
/// write (`WriteKind::FirmwareUpdate`: simulator only for now), and reports `(bytes sent, total)` as the pedal
/// acknowledges each chunk.
pub(crate) fn install_in(
    session: Option<&mut Session>,
    image: &[u8],
    progress: &mut dyn FnMut(usize, usize),
) -> Result<(), String> {
    let s = session.ok_or("not connected")?;
    hardware_write_allowed(&s.source, WriteKind::FirmwareUpdate, "")?;
    let tree = s.tree.clone();
    s.client
        .firmware_update_with(&tree, image, progress)
        .map_err(|e| note_link(s, e))
}

/// Ask which firmware file to use (the system file dialog) and keep it ready to install. `None` if cancelled.
#[tauri::command]
pub async fn firmware_choose_file<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, FirmwareState>,
) -> Result<Option<FirmwareFile>, String> {
    // coverage: opens a real system dialog; the reading is `image_from_file`, tested on its own.
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let (tx, rx) = std::sync::mpsc::channel();
        app.dialog()
            .file()
            .add_filter("Firmware (.upd, or the vendor's zip)", &["upd", "zip"])
            .pick_file(move |p| drop(tx.send(p)));
        let chosen = tauri::async_runtime::spawn_blocking(move || rx.recv())
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        let Some(path) = chosen.and_then(|c| c.into_path().ok()) else {
            return Ok(None);
        };
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("firmware")
            .to_string();
        let image = tauri::async_runtime::spawn_blocking(move || {
            let len = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
            if len > 2 * stomp_core::client::firmware_update::MAX_IMAGE as u64 {
                return Err("That file is too big to be firmware.".to_string());
            }
            image_from_file(&name, std::fs::read(&path).map_err(|e| e.to_string())?)
        })
        .await
        .map_err(|e| e.to_string())??;
        let file = FirmwareFile {
            name: image.0.clone(),
            size: image.1.len(),
        };
        *state.0.lock().map_err(|e| e.to_string())? = Some(image);
        Ok(Some(file))
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        Err("Installing firmware is not available on this device.".into())
    }
}

/// Install the chosen file on the connected pedal (in update mode). Progress goes to the page as `firmware-progress`
/// events. The file stays chosen, so a failed attempt can be tried again.
#[tauri::command]
pub async fn firmware_install<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, FirmwareState>,
) -> Result<(), String> {
    let image = state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .map(|(_, b)| b.clone())
        .ok_or("Choose a firmware file first.")?;
    let events = app.clone();
    with_session(app, move |s| {
        install_in(s, &image, &mut |done, total| {
            let _ = events.emit(
                "firmware-progress",
                serde_json::json!({ "done": done, "total": total }),
            );
        })
    })
    .await
}

/// Forget the chosen file.
#[tauri::command]
pub fn firmware_clear(state: State<'_, FirmwareState>) -> Result<(), String> {
    *state.0.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

fn fetch(url: &str) -> Result<String, String> {
    let cfg = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .build();
    let agent: ureq::Agent = cfg.into();
    agent
        .get(url)
        .header("User-Agent", "stompstation-control firmware check")
        .call()
        .map_err(|e| format!("Could not reach the vendor's firmware page: {e}"))?
        .body_mut()
        .read_to_string()
        .map_err(|e| format!("Could not read the vendor's firmware page: {e}"))
}

pub fn check_html(current: &str, html: &str, model: Model) -> FirmwareCheck {
    let releases = firmware::parse_releases_for(html, model);
    let latest = releases
        .iter()
        .filter(|r| !r.pre_release)
        .map(|r| r.version.to_string())
        .next()
        .unwrap_or_default();
    match firmware::compare(current, &releases) {
        Outcome::UpToDate => FirmwareCheck::UpToDate { latest },
        Outcome::Newer(r) => FirmwareCheck::Newer {
            latest: r.version.to_string(),
            url: r.url,
        },
        Outcome::Ahead => FirmwareCheck::Ahead { latest },
        Outcome::Unknown => FirmwareCheck::Unknown,
    }
}

fn model_of(core: Option<bool>) -> Model {
    if core == Some(true) {
        Model::Core
    } else {
        Model::Pro
    }
}

/// `current` is the version the connected pedal reports (Settings > About shows the same text).
#[tauri::command]
pub async fn firmware_check(current: String, core: Option<bool>) -> Result<FirmwareCheck, String> {
    let model = model_of(core);
    let html = tauri::async_runtime::spawn_blocking(move || fetch(model.page_url()))
        .await
        .map_err(|e| e.to_string())??;
    Ok(check_html(&current, &html, model))
}

/// Open the vendor's firmware page in the system browser (the webview does not follow external links).
/// Takes no URL: only the vendor's PRO or Core page is ever opened.
#[tauri::command]
pub fn firmware_open_page(core: Option<bool>) -> Result<(), String> {
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    return open::that(model_of(core).page_url()).map_err(|e| e.to_string());
    #[cfg(any(target_os = "ios", target_os = "android"))]
    Err("Not available on this device.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::Boxed;
    use std::io::Write;
    use stomp_core::sim::SimDevice;
    use stomp_core::Client;

    const UPDATE_TREE: &str = include_str!("../../../tests/fixtures/pro_update_mode_tree.txt");

    fn elf(len: usize) -> Vec<u8> {
        let mut v = b"\x7fELF".to_vec();
        v.resize(len, 7);
        v
    }

    fn session(tree_text: &str, source: &str) -> Session {
        let mut client: Client<Boxed> =
            Client::new(Box::new(SimDevice::from_browse(tree_text).unwrap()));
        let tree = client.browse("root").unwrap();
        Session {
            client,
            tree,
            source: source.into(),
            editing: false,
            broken: false,
        }
    }

    fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (name, data) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    #[test]
    fn a_plain_upd_or_the_one_inside_a_zip_is_accepted() {
        let img = elf(5000);
        assert_eq!(
            image_from_file("a.upd", img.clone()).unwrap(),
            ("a.upd".into(), img.clone())
        );
        let z = zip_of(&[("readme.txt", b"hi"), ("dir/fw_2_5_3.upd", &img)]);
        assert_eq!(
            image_from_file("pro.zip", z).unwrap(),
            ("fw_2_5_3.upd".into(), img)
        );
    }

    #[test]
    fn other_files_are_refused() {
        assert!(image_from_file("x.upd", b"plain text".to_vec()).is_err());
        assert!(image_from_file("x.zip", b"PK not really a zip".to_vec()).is_err());
        let img = elf(100);
        let none = zip_of(&[("readme.txt", b"hi")]);
        assert!(image_from_file("x.zip", none)
            .unwrap_err()
            .contains("no .upd"));
        let two = zip_of(&[("a.upd", &img), ("b.upd", &img)]);
        assert!(image_from_file("x.zip", two)
            .unwrap_err()
            .contains("more than one"));
        let notelf = zip_of(&[("a.upd", b"not an elf file")]);
        assert!(image_from_file("x.zip", notelf).is_err());
    }

    #[test]
    fn the_simulator_in_update_mode_takes_the_whole_image_with_progress() {
        let mut s = session(UPDATE_TREE, "sim");
        let img = elf(3 * 2048 + 100);
        let mut seen = Vec::new();
        install_in(Some(&mut s), &img, &mut |d, t| seen.push((d, t))).unwrap();
        assert_eq!(seen.last(), Some(&(img.len(), img.len())));
        assert_eq!(seen.len(), 1 + 4);
    }

    #[test]
    fn a_real_pedal_is_refused_before_anything_is_sent() {
        for src in ["usb", "ble", "wifi"] {
            let mut s = session(UPDATE_TREE, src);
            let e = install_in(Some(&mut s), &elf(100), &mut |_, _| {}).unwrap_err();
            assert!(e.contains("simulator"), "{src}: {e}");
        }
    }

    #[test]
    fn not_connected_and_not_in_update_mode_are_refused() {
        assert_eq!(
            install_in(None, &elf(100), &mut |_, _| {}).unwrap_err(),
            "not connected"
        );
        let mut s = session(crate::session::SIM_TREE, "sim");
        let e = install_in(Some(&mut s), &elf(100), &mut |_, _| {}).unwrap_err();
        assert!(e.contains("update mode"), "{e}");
    }
    const PAGE: &str = r#"<p><strong>Version 2.5.3</strong> <a href="https://sonulab.com/wp-content/uploads/2026/11/s_pro_2_5_3.zip">download</a></p>
<p><strong>Version 2.0.10</strong> <a href="https://sonulab.com/wp-content/uploads/2026/09/s_pro_2_0_10.zip">download</a></p>"#;

    #[test]
    fn reports_the_state() {
        assert_eq!(
            check_html("2.2.4", PAGE, Model::Pro),
            FirmwareCheck::Newer {
                latest: "2.5.3".into(),
                url: "https://sonulab.com/wp-content/uploads/2026/11/s_pro_2_5_3.zip".into()
            }
        );
        assert_eq!(
            check_html("2.5.3", PAGE, Model::Pro),
            FirmwareCheck::UpToDate {
                latest: "2.5.3".into()
            }
        );
        assert_eq!(
            check_html("3.0.0", PAGE, Model::Pro),
            FirmwareCheck::Ahead {
                latest: "2.5.3".into()
            }
        );
        assert_eq!(
            check_html("2.5.3", "<html></html>", Model::Pro),
            FirmwareCheck::Unknown
        );
    }
}
