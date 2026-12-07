use crate::{
    config::{self, Background, BackgroundKind, CONFIG_UPDATE_LOCK, Config},
    i18n::{self, Key},
};
use std::{
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    sync::PoisonError,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;

const IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "avif"];
const VIDEO_EXTENSIONS: &[&str] = &["mp4", "webm"];

pub fn kind_for_extension(ext: &str) -> Option<BackgroundKind> {
    let matches = |extensions: &[&str]| {
        extensions
            .iter()
            .any(|candidate| candidate.eq_ignore_ascii_case(ext))
    };
    if matches(VIDEO_EXTENSIONS) {
        Some(BackgroundKind::Video)
    } else if matches(IMAGE_EXTENSIONS) {
        Some(BackgroundKind::Image)
    } else {
        None
    }
}

#[tauri::command]
pub async fn pick_background(app: AppHandle) -> Result<Option<Config>, String> {
    let lang = i18n::current(&app);
    let (send, receive) = oneshot::channel();
    app.dialog()
        .file()
        .add_filter(i18n::text(lang, Key::DialogImage), IMAGE_EXTENSIONS)
        .add_filter(i18n::text(lang, Key::DialogVideo), VIDEO_EXTENSIONS)
        .pick_file(move |selection| {
            let _ = send.send(selection);
        });

    let Some(selection) = receive.await.map_err(|err| err.to_string())? else {
        return Ok(None);
    };
    let source = selection.into_path().map_err(|err| err.to_string())?;
    let directory = resolve_background_dir(&app)?;
    let path = config::try_config_path(&app).map_err(|err| err.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|err| err.to_string())?
            .as_millis();
        let _guard = CONFIG_UPDATE_LOCK
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let updated = store_background(&source, &directory, &path, timestamp)?;
        app.emit("config-changed", &updated)
            .map_err(|err| err.to_string())?;
        Ok(Some(updated))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn background_dir(app: AppHandle) -> Result<String, String> {
    resolve_background_dir(&app)?
        .into_os_string()
        .into_string()
        .map_err(|_| "Background directory is not valid Unicode".to_owned())
}

fn resolve_background_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("backgrounds"))
        .map_err(|err| err.to_string())
}

fn store_background(
    source: &Path,
    directory: &Path,
    config_path: &Path,
    timestamp: u128,
) -> Result<Config, String> {
    let ext = source
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default();
    let kind = kind_for_extension(ext).ok_or("Unsupported background file extension")?;
    let mut cfg = config::load_for_update(config_path).map_err(|err| err.to_string())?;
    let file = copy_background(source, directory, timestamp, &ext.to_ascii_lowercase())
        .map_err(|err| err.to_string())?;
    let previous = cfg.background.replace(Background {
        kind,
        file: file.clone(),
    });
    if let Err(err) = config::save(config_path, &cfg) {
        remove_copy(&directory.join(&file));
        return Err(err.to_string());
    }
    if let Some(previous) = previous {
        // Restrict deletion to filenames inside the background directory.
        let path = Path::new(&previous.file);
        if path.file_name() == Some(path.as_os_str()) && !previous.file.eq_ignore_ascii_case(&file)
        {
            remove_copy(&directory.join(path));
        }
    }
    Ok(cfg)
}

fn copy_background(
    source: &Path,
    directory: &Path,
    mut timestamp: u128,
    ext: &str,
) -> io::Result<String> {
    let mut source = File::open(source)?;
    fs::create_dir_all(directory)?;
    loop {
        let name = format!("{timestamp}.{ext}");
        let path = directory.join(&name);
        let mut target = match File::create_new(&path) {
            Ok(target) => target,
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                timestamp += 1;
                continue;
            }
            Err(err) => return Err(err),
        };
        let result = io::copy(&mut source, &mut target);
        drop(target);
        if let Err(err) = result {
            remove_copy(&path);
            return Err(err);
        }
        return Ok(name);
    }
}

fn remove_copy(path: &Path) {
    if let Err(err) = fs::remove_file(path)
        && err.kind() != io::ErrorKind::NotFound
    {
        log::warn!("Could not remove background copy {}: {err}", path.display());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn recognizes_supported_extensions_regardless_of_case() {
        for ext in ["jpg", "JPEG", "png", "WEBP", "gif", "AvIf"] {
            assert_eq!(kind_for_extension(ext), Some(BackgroundKind::Image));
        }
        for ext in ["MP4", "WebM"] {
            assert_eq!(kind_for_extension(ext), Some(BackgroundKind::Video));
        }
        for ext in ["", ".jpg", "svg", "exe"] {
            assert_eq!(kind_for_extension(ext), None);
        }
    }

    #[test]
    fn replaces_the_previous_background_without_overwriting_a_timestamp_collision() {
        let tmp = tempdir().unwrap();
        let source = tmp.path().join("selected.WEBM");
        let directory = tmp.path().join("backgrounds");
        let config_path = tmp.path().join("config.json");
        fs::create_dir(&directory).unwrap();
        fs::write(&source, b"new").unwrap();
        fs::write(directory.join("123.webm"), b"previous").unwrap();
        let mut expected = Config {
            background: Some(Background {
                kind: BackgroundKind::Video,
                file: "123.webm".into(),
            }),
            autostart: true,
            ..Config::default()
        };
        config::save(&config_path, &expected).unwrap();

        let updated = store_background(&source, &directory, &config_path, 123).unwrap();

        expected.background.as_mut().unwrap().file = "124.webm".into();
        assert_eq!(updated, expected);
        assert_eq!(config::load(&config_path), expected);
        assert_eq!(fs::read(directory.join("124.webm")).unwrap(), b"new");
        assert!(!directory.join("123.webm").exists());
    }

    #[test]
    fn removes_the_new_copy_if_config_cannot_be_saved() {
        let tmp = tempdir().unwrap();
        let source = tmp.path().join("selected.jpg");
        let directory = tmp.path().join("backgrounds");
        let config_path = tmp.path().join("config.json");
        fs::write(&source, b"new").unwrap();
        fs::write(&config_path, "{}").unwrap();
        fs::create_dir(config_path.with_extension("json.tmp")).unwrap();

        assert!(store_background(&source, &directory, &config_path, 123).is_err());
        assert!(directory.is_dir());
        assert!(!directory.join("123.jpg").exists());
    }

    #[test]
    fn keeps_a_corrupt_config_and_skips_copying_the_background() {
        let tmp = tempdir().unwrap();
        let source = tmp.path().join("selected.jpg");
        let directory = tmp.path().join("backgrounds");
        let config_path = tmp.path().join("config.json");
        fs::write(&source, b"new").unwrap();
        fs::write(&config_path, b"{invalid JSON").unwrap();

        assert!(store_background(&source, &directory, &config_path, 123).is_err());
        assert!(!directory.exists());
        assert_eq!(fs::read(&config_path).unwrap(), b"{invalid JSON");
    }

    #[test]
    fn keeps_the_new_copy_when_the_configured_filename_matches_but_is_missing() {
        let tmp = tempdir().unwrap();
        let source = tmp.path().join("selected.jpg");
        let directory = tmp.path().join("backgrounds");
        let config_path = tmp.path().join("config.json");
        fs::write(&source, b"new").unwrap();
        let cfg = Config {
            background: Some(Background {
                kind: BackgroundKind::Image,
                file: "123.jpg".into(),
            }),
            ..Config::default()
        };
        config::save(&config_path, &cfg).unwrap();

        let updated = store_background(&source, &directory, &config_path, 123).unwrap();

        assert_eq!(config::load(&config_path), updated);
        let file = updated.background.unwrap().file;
        assert_eq!(fs::read(directory.join(file)).unwrap(), b"new");
    }
}
