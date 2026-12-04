use crate::{
    i18n,
    tray::{self, TrayItems},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError, atomic::Ordering},
};
use tauri::{AppHandle, Emitter, Manager};

pub(crate) static CONFIG_UPDATE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum BackgroundKind {
    Image,
    Video,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Background {
    pub kind: BackgroundKind,
    pub file: String,
}

/// The now-playing card and lyrics boxes of one scene, set in the editor.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Boxes {
    pub vinyl: Rect,
    pub lyrics: Rect,
}

/// The on-screen clock and date.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Clock {
    pub enabled: bool,
    pub rect: Rect,
}

impl Default for Clock {
    fn default() -> Self {
        Self { enabled: false, rect: Rect { x: 0.7, y: 0.05, w: 0.26, h: 0.16 } }
    }
}

/// A name the user writes on the wallpaper. Empty text shows nothing.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Nickname {
    pub text: String,
    /// Font id (see src/scene/fonts.ts), or None for the built-in display face.
    pub font: Option<String>,
    /// "glow", "outline", "solid" or "chrome" (see src/scene/nickname.ts).
    pub style: String,
    /// "#rrggbb", or None to follow the song colour.
    pub colour: Option<String>,
    pub rect: Rect,
}

impl Default for Nickname {
    fn default() -> Self {
        Self {
            text: String::new(),
            font: None,
            style: "glow".into(),
            colour: None,
            rect: Rect { x: 0.05, y: 0.05, w: 0.3, h: 0.1 },
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Config {
    pub background: Option<Background>,
    pub vinyl: Rect,
    pub lyrics: Rect,
    pub autostart: bool,
    /// Active scene id (see src/scenes/scenes.ts), or None for the plain wallpaper.
    pub scene: Option<String>,
    /// Lyric font id (see src/scene/fonts.ts), or None for the built-in fonts.
    pub font: Option<String>,
    /// Edit-style lyric motion ("instagram", "cinematic" or "hard"), or None for instagram.
    pub motion: Option<String>,
    /// Box positions per scene id; a scene without an entry uses its own default layout.
    pub scene_layouts: BTreeMap<String, Boxes>,
    pub clock: Clock,
    pub nickname: Nickname,
    /// Full-screen look: the taskbar turns see-through over the wallpaper.
    pub fullscreen: bool,
    /// "tr" or "en", or None to follow the Windows display language.
    pub language: Option<String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            scene: None,
            font: None,
            motion: None,
            background: None,
            vinyl: Rect {
                x: 0.08,
                y: 0.55,
                w: 0.18,
                h: 0.32,
            },
            lyrics: Rect {
                x: 0.30,
                y: 0.68,
                w: 0.45,
                h: 0.12,
            },
            autostart: false,
            scene_layouts: BTreeMap::new(),
            clock: Clock::default(),
            nickname: Nickname::default(),
            fullscreen: false,
            language: None,
        }
    }
}

pub fn load(path: &Path) -> Config {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn save(path: &Path, cfg: &Config) -> io::Result<()> {
    let bytes = serde_json::to_vec_pretty(cfg).map_err(io::Error::other)?;
    write_atomically(path, &bytes)
}

pub(crate) fn write_atomically(path: &Path, bytes: &[u8]) -> io::Result<()> {
    // Writes within the app share a temporary filename for each destination.
    static SAVE_LOCK: Mutex<()> = Mutex::new(());
    let _guard = SAVE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);

    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        fs::create_dir_all(parent)?;
    }
    let mut temp_path = path.as_os_str().to_os_string();
    temp_path.push(".tmp");
    fs::write(&temp_path, bytes)?;
    fs::rename(temp_path, path)
}

pub(crate) fn try_config_path(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("config.json"))
}

/// Resolves the application's config file path.
///
/// # Panics
/// Panics if Tauri cannot resolve the app config directory.
pub fn config_path(app: &AppHandle) -> PathBuf {
    try_config_path(app).expect("could not resolve the app config directory")
}

#[tauri::command]
pub fn get_config(app: AppHandle) -> Config {
    try_config_path(&app)
        .map(|path| load(&path))
        .unwrap_or_default()
}

/// Box positions from the editor, for one scene (or the plain wallpaper with None).
#[derive(Deserialize, Clone, Debug)]
pub struct LayoutSave {
    pub scene: Option<String>,
    pub vinyl: Rect,
    pub lyrics: Rect,
    pub clock: Rect,
    pub nickname: Rect,
}

/// Writes the editor's boxes into the config; everything else stays as it is.
pub fn apply_layout(cfg: &mut Config, layout: LayoutSave) {
    let boxes = Boxes { vinyl: layout.vinyl, lyrics: layout.lyrics };
    match layout.scene {
        Some(scene) => {
            cfg.scene_layouts.insert(scene, boxes);
        }
        None => {
            cfg.vinyl = boxes.vinyl;
            cfg.lyrics = boxes.lyrics;
        }
    }
    cfg.clock.rect = layout.clock;
    cfg.nickname.rect = layout.nickname;
}

#[tauri::command]
pub fn save_layout(app: AppHandle, layout: LayoutSave) -> Result<Config, String> {
    update(&app, |cfg| apply_layout(cfg, layout))
}

/// Forgets the edited boxes of a scene, so its own layout comes back.
#[tauri::command]
pub fn reset_layout(app: AppHandle, scene: Option<String>) -> Result<Config, String> {
    update(&app, |cfg| match scene {
        Some(scene) => {
            cfg.scene_layouts.remove(&scene);
        }
        None => {
            let plain = Config::default();
            cfg.vinyl = plain.vinyl;
            cfg.lyrics = plain.lyrics;
        }
    })
}

/// One change from the control window or the tray.
#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "key", content = "value", rename_all = "camelCase")]
pub enum Setting {
    Scene(Option<String>),
    Font(Option<String>),
    Motion(Option<String>),
    ClockEnabled(bool),
    NicknameText(String),
    NicknameFont(Option<String>),
    NicknameStyle(String),
    NicknameColour(Option<String>),
    Fullscreen(bool),
    Language(Option<String>),
}

pub fn apply_setting(cfg: &mut Config, setting: Setting) {
    match setting {
        Setting::Scene(v) => cfg.scene = v,
        Setting::Font(v) => cfg.font = v,
        Setting::Motion(v) => cfg.motion = v,
        Setting::ClockEnabled(v) => cfg.clock.enabled = v,
        // A name, not an essay: keep it to one short line.
        Setting::NicknameText(v) => cfg.nickname.text = v.trim().chars().take(40).collect(),
        Setting::NicknameFont(v) => cfg.nickname.font = v,
        Setting::NicknameStyle(v) => cfg.nickname.style = v,
        Setting::NicknameColour(v) => cfg.nickname.colour = v,
        Setting::Fullscreen(v) => cfg.fullscreen = v,
        Setting::Language(v) => {
            cfg.language = v.filter(|language| matches!(language.as_str(), "tr" | "en"));
        }
    }
}

#[tauri::command]
pub fn set_setting(app: AppHandle, setting: Setting) -> Result<Config, String> {
    let fullscreen = matches!(setting, Setting::Fullscreen(_));
    let cfg = update(&app, |cfg| apply_setting(cfg, setting))?;
    if fullscreen {
        crate::desktop::taskbar::set_clear(cfg.fullscreen);
    }
    Ok(cfg)
}

/// Load, change, save, tell every window.
pub fn update(app: &AppHandle, change: impl FnOnce(&mut Config)) -> Result<Config, String> {
    let path = try_config_path(app).map_err(|err| err.to_string())?;
    let guard = CONFIG_UPDATE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    let mut cfg = load(&path);
    let old_lang = i18n::resolve(cfg.language.as_deref());
    change(&mut cfg);
    let new_lang = i18n::resolve(cfg.language.as_deref());
    save(&path, &cfg).map_err(|err| err.to_string())?;
    let emitted = app.emit("config-changed", &cfg);
    drop(guard);

    if old_lang != new_lang {
        let handle = app.clone();
        if let Err(err) = app.run_on_main_thread(move || {
            // A newer update may have saved before this callback ran.
            let lang = i18n::current(&handle);
            let paused = handle
                .try_state::<TrayItems>()
                .is_some_and(|items| items.manual.load(Ordering::Relaxed));
            tray::relabel(&handle, lang, paused);
        }) {
            log::warn!("Could not schedule the tray language update ({err})");
        }
    }
    emitted.map_err(|err| err.to_string())?;
    Ok(cfg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn layout(scene: Option<&str>, x: f64) -> LayoutSave {
        let r = Rect { x, y: 0.1, w: 0.2, h: 0.2 };
        LayoutSave { scene: scene.map(Into::into), vinyl: r.clone(), lyrics: r.clone(), clock: r.clone(), nickname: r }
    }

    #[test]
    fn a_scene_layout_is_kept_apart_from_the_plain_one() {
        let mut cfg = Config::default();
        apply_layout(&mut cfg, layout(Some("crown"), 0.5));
        assert_eq!(cfg.scene_layouts["crown"].vinyl.x, 0.5);
        assert_eq!(cfg.vinyl, Config::default().vinyl);
        assert_eq!(cfg.clock.rect.x, 0.5);
        apply_layout(&mut cfg, layout(None, 0.3));
        assert_eq!(cfg.vinyl.x, 0.3);
        assert_eq!(cfg.scene_layouts["crown"].vinyl.x, 0.5);
    }

    #[test]
    fn settings_arrive_as_key_and_value() {
        let mut cfg = Config::default();
        let setting: Setting = serde_json::from_str(r#"{"key":"nicknameText","value":"  orys  "}"#).unwrap();
        apply_setting(&mut cfg, setting);
        assert_eq!(cfg.nickname.text, "orys");
        let setting: Setting = serde_json::from_str(r#"{"key":"scene","value":null}"#).unwrap();
        cfg.scene = Some("crown".into());
        apply_setting(&mut cfg, setting);
        assert_eq!(cfg.scene, None);
    }

    #[test]
    fn language_setting_accepts_supported_languages_and_null() {
        let mut cfg = Config::default();
        for (json, expected) in [
            (r#"{"key":"language","value":"tr"}"#, Some("tr")),
            (r#"{"key":"language","value":"en"}"#, Some("en")),
            (r#"{"key":"language","value":null}"#, None),
        ] {
            let setting: Setting = serde_json::from_str(json).unwrap();
            assert!(matches!(&setting, Setting::Language(value) if value.as_deref() == expected));
            apply_setting(&mut cfg, setting);
            assert_eq!(cfg.language.as_deref(), expected);
        }
    }

    #[test]
    fn unsupported_language_setting_restores_system_default() {
        let mut cfg = Config {
            language: Some("tr".into()),
            ..Config::default()
        };
        apply_setting(&mut cfg, Setting::Language(Some("TR".into())));
        assert_eq!(cfg.language, None);
    }

    #[test]
    fn a_long_nickname_is_cut_to_one_line() {
        let mut cfg = Config::default();
        apply_setting(&mut cfg, Setting::NicknameText("ş".repeat(80)));
        assert_eq!(cfg.nickname.text.chars().count(), 40);
    }

    #[test]
    fn old_config_without_scene_still_loads() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");
        std::fs::write(&path, r#"{"background":null,"autostart":true}"#).unwrap();
        let cfg = load(&path);
        assert!(cfg.autostart);
        assert_eq!(cfg.scene, None);
        assert_eq!(cfg.language, None);
    }

    #[test]
    fn load_missing_returns_default() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");

        assert_eq!(load(&path), Config::default());
    }

    #[test]
    fn roundtrip() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("nested").join("config.json");
        let cfg = Config {
            language: Some("en".into()),
            vinyl: Rect {
                x: 0.2,
                y: 0.3,
                w: 0.4,
                h: 0.5,
            },
            background: Some(Background {
                kind: BackgroundKind::Video,
                file: "background.mp4".into(),
            }),
            ..Config::default()
        };

        save(&path, &Config::default()).unwrap();
        save(&path, &cfg).unwrap();

        assert_eq!(load(&path), cfg);
        assert!(!path.with_file_name("config.json.tmp").exists());
    }

    #[test]
    fn load_corrupt_returns_default() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");
        std::fs::write(&path, "{not json").unwrap();

        assert_eq!(load(&path), Config::default());
    }
}
