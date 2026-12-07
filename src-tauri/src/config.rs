use crate::{
    i18n,
    tray::{self, TrayItems},
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError, atomic::Ordering},
};
use tauri::{AppHandle, Emitter, Manager};

pub(crate) static CONFIG_UPDATE_LOCK: Mutex<()> = Mutex::new(());
type RawFields = BTreeMap<String, Box<RawValue>>;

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

const MOTION_STYLES: [&str; 9] = [
    "instagram", "cinematic", "hard", "constellation", "poster", "metro", "drift", "focus", "reel",
];

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub enum LyricAlignment {
    Left,
    Right,
    #[default]
    #[serde(other)]
    Center,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub enum LyricColourMode {
    Scene,
    Custom,
    #[default]
    #[serde(other)]
    Auto,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub enum AccentMode {
    Custom,
    #[default]
    #[serde(other)]
    Auto,
}

// A malformed new field falls back by itself, preserving other appearance settings
// and layout data. Missing fields use the same defaults.
macro_rules! appearance_group {
    ($name:ident { $($field:ident: $ty:ty = $default:expr, $key:literal;)+ }) => {
        #[derive(Serialize, Clone, PartialEq, Debug)]
        pub struct $name {
            $(#[serde(rename = $key)] pub $field: $ty,)+
        }

        impl Default for $name {
            fn default() -> Self {
                Self { $($field: $default,)+ }
            }
        }

        impl $name {
            fn apply_fields(&mut self, mut values: serde_json::Map<String, serde_json::Value>) {
                $(if let Some(value) = values.remove($key) {
                    self.$field = serde_json::from_value(value).unwrap_or_else(|_| $default);
                })+
            }
        }

        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let raw = Box::<RawValue>::deserialize(deserializer)?;
                let mut settings = Self::default();
                if let Ok(fields) = serde_json::from_str::<RawFields>(raw.get()) {
                    settings.apply_fields(fields.into_iter().filter_map(|(name, value)| {
                        serde_json::from_str(value.get()).ok().map(|parsed| (name, parsed))
                    }).collect());
                }
                Ok(settings)
            }
        }
    };
}

appearance_group!(LyricAppearance {
    scale: f64 = 1.0, "scale";
    line_spacing: f64 = 1.0, "lineSpacing";
    letter_spacing: f64 = 0.0, "letterSpacing";
    weight: i32 = 750, "weight";
    alignment: LyricAlignment = LyricAlignment::Center, "alignment";
    colour_mode: LyricColourMode = LyricColourMode::Auto, "colourMode";
    colour: String = "#faf5ed".into(), "colour";
    accent_mode: AccentMode = AccentMode::Auto, "accentMode";
    accent: String = "#f4b05c".into(), "accent";
});

appearance_group!(FocusAppearance {
    follow_cover: bool = true, "followCover";
    sung_colour: String = "#ffe0ef".into(), "sungColour";
    unsung_level: f64 = 0.45, "unsungLevel";
    glow_colour: String = "#f78bc0".into(), "glowColour";
    glow_strength: f64 = 0.5, "glowStrength";
});

appearance_group!(AmbientAppearance {
    blur: f64 = 36.0, "blur";
    scrim: f64 = 0.6, "scrim";
    hold: f64 = 3.0, "hold";
    intro: bool = true, "intro";
});

appearance_group!(EdgeLight {
    preset: String = "custom".into(), "preset";
    reactivity: f64 = 1.0, "reactivity";
    smoothness: f64 = 1.0, "smoothness";
    softness: f64 = 1.0, "softness";
    length: f64 = 1.0, "length";
    width: f64 = 1.0, "width";
    speed: f64 = 1.0, "speed";
    tempo_lock: bool = false, "tempoLock";
    lap_bars: f64 = 4.0, "lapBars";
    burst: f64 = 1.0, "burst";
    idle: String = "hairline".into(), "idle";
    colour_mode: String = "coverShift".into(), "colourMode";
    custom_colour: String = "#ecb24a".into(), "customColour";
    inner_glow: f64 = 1.0, "innerGlow";
    corner_radius: f64 = 0.04, "cornerRadius";
    fps_cap: f64 = 60.0, "fpsCap";
});

impl EdgeLight {
    fn normalize(&mut self) {
        fn ranged(value: f64, min: f64, max: f64, default: f64) -> f64 {
            if value.is_finite() { value.clamp(min, max) } else { default }
        }

        let defaults = Self::default();
        self.reactivity = ranged(self.reactivity, 0.0, 1.5, defaults.reactivity);
        self.smoothness = ranged(self.smoothness, 0.5, 2.5, defaults.smoothness);
        self.softness = ranged(self.softness, 0.6, 1.6, defaults.softness);
        self.length = ranged(self.length, 0.5, 1.8, defaults.length);
        self.width = ranged(self.width, 0.5, 1.6, defaults.width);
        self.speed = ranged(self.speed, 0.25, 2.0, defaults.speed);
        self.burst = ranged(self.burst, 0.0, 1.0, defaults.burst);
        self.inner_glow = ranged(self.inner_glow, 0.0, 1.0, defaults.inner_glow);
        self.corner_radius = ranged(self.corner_radius, 0.0, 0.12, defaults.corner_radius);
        if !matches!(self.preset.as_str(), "custom" | "calm" | "club" | "cinematic" | "reactive" | "glass") {
            self.preset = defaults.preset;
        }
        if !matches!(self.idle.as_str(), "hairline" | "off") {
            self.idle = defaults.idle;
        }
        if !matches!(self.colour_mode.as_str(), "coverShift" | "cover" | "custom") {
            self.colour_mode = defaults.colour_mode;
        }
        if ![1.0, 2.0, 4.0, 8.0].contains(&self.lap_bars) {
            self.lap_bars = defaults.lap_bars;
        }
        if ![30.0, 60.0].contains(&self.fps_cap) {
            self.fps_cap = defaults.fps_cap;
        }
        self.custom_colour = hex_colour(&self.custom_colour).unwrap_or(defaults.custom_colour);
    }
}

fn read_edge_light<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<EdgeLight, D::Error> {
    let mut settings = EdgeLight::deserialize(deserializer)?;
    settings.normalize();
    Ok(settings)
}

fn write_edge_light<S: serde::Serializer>(settings: &EdgeLight, serializer: S) -> Result<S::Ok, S::Error> {
    let mut settings = settings.clone();
    settings.normalize();
    settings.serialize(serializer)
}

fn read_motion_speed<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<BTreeMap<String, f64>, D::Error> {
    let raw = Box::<RawValue>::deserialize(deserializer)?;
    let fields = serde_json::from_str::<RawFields>(raw.get()).unwrap_or_default();
    Ok(fields.into_iter().filter_map(|(style, value)| {
        serde_json::from_str(value.get()).ok().map(|speed| (style, speed))
    }).collect())
}

fn read_queue_count<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<i32, D::Error> {
    let raw = Box::<RawValue>::deserialize(deserializer)?;
    Ok(serde_json::from_str(raw.get()).unwrap_or(crate::media::queue::MAX_NEXT as i32))
}

fn enabled_by_default<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<bool, D::Error> {
    let raw = Box::<RawValue>::deserialize(deserializer)?;
    Ok(serde_json::from_str(raw.get()).unwrap_or(true))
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
    /// Motion style id (see MOTION_STYLES), or None for instagram.
    pub motion: Option<String>,
    #[serde(default, rename = "lyricAppearance")]
    pub lyric_appearance: LyricAppearance,
    #[serde(default, rename = "focusAppearance")]
    pub focus_appearance: FocusAppearance,
    #[serde(default, rename = "motionSpeed", deserialize_with = "read_motion_speed")]
    pub motion_speed: BTreeMap<String, f64>,
    #[serde(default, rename = "ambientAppearance")]
    pub ambient_appearance: AmbientAppearance,
    /// Box positions per scene id; a scene without an entry uses its own default layout.
    pub scene_layouts: BTreeMap<String, Boxes>,
    pub clock: Clock,
    pub nickname: Nickname,
    /// Full-screen look: the taskbar turns see-through over the wallpaper.
    pub fullscreen: bool,
    /// Show the next songs from Spotify's queue next to the card.
    #[serde(deserialize_with = "enabled_by_default")]
    pub queue: bool,
    /// Look up covers for the queued songs (sends their titles to Apple's iTunes Search).
    #[serde(rename = "queueCovers", alias = "queue_covers", deserialize_with = "enabled_by_default")]
    pub queue_covers: bool,
    #[serde(rename = "queueCount", deserialize_with = "read_queue_count")]
    pub queue_count: i32,
    /// A light along the screen edges that swells and shifts colour with the music.
    #[serde(rename = "edgeGlow", alias = "edge_glow", deserialize_with = "enabled_by_default")]
    pub edge_glow: bool,
    #[serde(
        rename = "edgeLight", alias = "edge_light",
        deserialize_with = "read_edge_light", serialize_with = "write_edge_light"
    )]
    pub edge_light: EdgeLight,
    /// "tr" or "en", or None to follow the Windows display language.
    pub language: Option<String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            scene: None,
            font: None,
            motion: None,
            lyric_appearance: LyricAppearance::default(),
            focus_appearance: FocusAppearance::default(),
            motion_speed: BTreeMap::new(),
            ambient_appearance: AmbientAppearance::default(),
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
            queue: true,
            queue_covers: true,
            queue_count: crate::media::queue::MAX_NEXT as i32,
            edge_glow: true,
            edge_light: EdgeLight::default(),
            language: None,
        }
    }
}

pub fn load(path: &Path) -> Config {
    load_for_update(path).unwrap_or_else(|err| {
        log::warn!("Could not load configuration from {}: {err}", path.display());
        Config::default()
    })
}

/// Mutations must preserve the file if its contents cannot be recovered.
pub(crate) fn load_for_update(path: &Path) -> io::Result<Config> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Config::default()),
        Err(err) => return Err(err),
    };
    let mut cfg = parse_config(&bytes).map_err(io::Error::other)?;
    cfg.normalize_appearance();
    Ok(cfg)
}

fn parse_config(bytes: &[u8]) -> serde_json::Result<Config> {
    serde_json::from_slice(bytes).or_else(|original_error| {
        // An invalid legacy field can still be isolated if the file is a JSON object.
        let mut fields: RawFields = serde_json::from_slice(bytes).map_err(|_| original_error)?;
        fields.retain(|key, value| {
            let field = BTreeMap::from([(key, value)]);
            let result = serde_json::to_vec(&field).and_then(|json| serde_json::from_slice::<Config>(&json));
            if let Err(err) = result {
                log::warn!("Ignoring invalid config field {key:?}: {err}");
                return false;
            }
            true
        });
        serde_json::from_slice(&serde_json::to_vec(&fields)?)
    })
}

fn hex_colour(value: &str) -> Option<String> {
    let digits = value.strip_prefix('#')?;
    (digits.len() == 6 && digits.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| value.to_ascii_lowercase())
}

fn set_hex_colour(current: &mut String, value: &str) {
    if let Some(colour) = hex_colour(value) {
        *current = colour;
    }
}

impl Config {
    fn normalize_appearance(&mut self) {
        let lyrics = &mut self.lyric_appearance;
        let lyric_defaults = LyricAppearance::default();
        lyrics.scale = lyrics.scale.clamp(0.6, 1.6);
        lyrics.line_spacing = lyrics.line_spacing.clamp(0.75, 1.75);
        lyrics.letter_spacing = lyrics.letter_spacing.clamp(-0.08, 0.16);
        lyrics.weight = lyrics.weight.clamp(100, 900);
        lyrics.colour = hex_colour(&lyrics.colour).unwrap_or(lyric_defaults.colour);
        lyrics.accent = hex_colour(&lyrics.accent).unwrap_or(lyric_defaults.accent);

        let focus = &mut self.focus_appearance;
        let focus_defaults = FocusAppearance::default();
        focus.sung_colour = hex_colour(&focus.sung_colour).unwrap_or(focus_defaults.sung_colour);
        focus.glow_colour = hex_colour(&focus.glow_colour).unwrap_or(focus_defaults.glow_colour);
        focus.unsung_level = focus.unsung_level.clamp(0.0, 1.0);
        focus.glow_strength = focus.glow_strength.clamp(0.0, 1.0);

        self.motion_speed.retain(|style, speed| {
            *speed = speed.clamp(0.5, 2.0);
            MOTION_STYLES.contains(&style.as_str()) && *speed != 1.0
        });
        let ambient = &mut self.ambient_appearance;
        ambient.blur = ambient.blur.clamp(0.0, 100.0);
        ambient.scrim = ambient.scrim.clamp(0.0, 1.0);
        ambient.hold = ambient.hold.clamp(0.0, 12.0);
        self.queue_count = self.queue_count.clamp(1, crate::media::queue::MAX_NEXT as i32);
        self.edge_light.normalize();
    }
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
    ClearBackground(()),
    Font(Option<String>),
    Motion(Option<String>),
    LyricScale(f64),
    LyricLineSpacing(f64),
    LyricLetterSpacing(f64),
    LyricWeight(i32),
    LyricAlignment(LyricAlignment),
    LyricColourMode(LyricColourMode),
    LyricColour(String),
    LyricAccentMode(AccentMode),
    LyricAccent(String),
    FocusFollowCover(bool),
    FocusSungColour(String),
    FocusUnsungLevel(f64),
    FocusGlowColour(String),
    FocusGlowStrength(f64),
    MotionSpeed { style: String, speed: f64 },
    AmbientBlur(f64),
    AmbientScrim(f64),
    AmbientHold(f64),
    AmbientIntro(bool),
    ClockEnabled(bool),
    NicknameText(String),
    NicknameFont(Option<String>),
    NicknameStyle(String),
    NicknameColour(Option<String>),
    Fullscreen(bool),
    Queue(bool),
    QueueCovers(bool),
    QueueCount(i32),
    EdgeGlow(bool),
    EdgeLight(serde_json::Value),
    Language(Option<String>),
}

pub fn apply_setting(cfg: &mut Config, setting: Setting) {
    match setting {
        Setting::Scene(v) => cfg.scene = v,
        Setting::ClearBackground(()) => cfg.background = None,
        Setting::Font(v) => cfg.font = v,
        Setting::Motion(v) => cfg.motion = v,
        Setting::LyricScale(v) => cfg.lyric_appearance.scale = v,
        Setting::LyricLineSpacing(v) => cfg.lyric_appearance.line_spacing = v,
        Setting::LyricLetterSpacing(v) => cfg.lyric_appearance.letter_spacing = v,
        Setting::LyricWeight(v) => cfg.lyric_appearance.weight = v,
        Setting::LyricAlignment(v) => cfg.lyric_appearance.alignment = v,
        Setting::LyricColourMode(v) => cfg.lyric_appearance.colour_mode = v,
        Setting::LyricColour(v) => set_hex_colour(&mut cfg.lyric_appearance.colour, &v),
        Setting::LyricAccentMode(v) => cfg.lyric_appearance.accent_mode = v,
        Setting::LyricAccent(v) => set_hex_colour(&mut cfg.lyric_appearance.accent, &v),
        Setting::FocusFollowCover(v) => cfg.focus_appearance.follow_cover = v,
        Setting::FocusSungColour(v) => set_hex_colour(&mut cfg.focus_appearance.sung_colour, &v),
        Setting::FocusUnsungLevel(v) => cfg.focus_appearance.unsung_level = v,
        Setting::FocusGlowColour(v) => set_hex_colour(&mut cfg.focus_appearance.glow_colour, &v),
        Setting::FocusGlowStrength(v) => cfg.focus_appearance.glow_strength = v,
        Setting::MotionSpeed { style, speed } => { cfg.motion_speed.insert(style, speed); }
        Setting::AmbientBlur(v) => cfg.ambient_appearance.blur = v,
        Setting::AmbientScrim(v) => cfg.ambient_appearance.scrim = v,
        Setting::AmbientHold(v) => cfg.ambient_appearance.hold = v,
        Setting::AmbientIntro(v) => cfg.ambient_appearance.intro = v,
        Setting::ClockEnabled(v) => cfg.clock.enabled = v,
        // A name, not an essay: keep it to one short line.
        Setting::NicknameText(v) => cfg.nickname.text = v.trim().chars().take(40).collect(),
        Setting::NicknameFont(v) => cfg.nickname.font = v,
        Setting::NicknameStyle(v) => cfg.nickname.style = v,
        Setting::NicknameColour(v) => cfg.nickname.colour = v,
        Setting::Fullscreen(v) => cfg.fullscreen = v,
        Setting::Queue(v) => cfg.queue = v,
        Setting::QueueCovers(v) => cfg.queue_covers = v,
        Setting::QueueCount(v) => cfg.queue_count = v,
        Setting::EdgeGlow(v) => cfg.edge_glow = v,
        Setting::EdgeLight(value) => {
            if let serde_json::Value::Object(mut fields) = value {
                if fields.get("customColour").is_some_and(|value| {
                    value.as_str().and_then(hex_colour).is_none()
                }) {
                    fields.remove("customColour");
                }
                cfg.edge_light.apply_fields(fields);
                cfg.edge_light.normalize();
            }
        }
        Setting::Language(v) => {
            cfg.language = v.filter(|language| matches!(language.as_str(), "tr" | "en"));
        }
    }
}

#[tauri::command]
pub fn set_setting(app: AppHandle, setting: Setting) -> Result<Config, String> {
    set_settings(app, vec![setting])
}

#[tauri::command]
pub fn set_settings(app: AppHandle, settings: Vec<Setting>) -> Result<Config, String> {
    update(&app, |cfg| {
        for setting in settings {
            apply_setting(cfg, setting);
        }
    })
}

/// Load, change, save, tell every window.
pub fn update(app: &AppHandle, change: impl FnOnce(&mut Config)) -> Result<Config, String> {
    let path = try_config_path(app).map_err(|err| err.to_string())?;
    let guard = CONFIG_UPDATE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    let mut cfg = load_for_update(&path).map_err(|err| err.to_string())?;
    let previous_display = (cfg.fullscreen, cfg.queue, cfg.queue_covers);
    let old_lang = i18n::resolve(cfg.language.as_deref());
    change(&mut cfg);
    cfg.normalize_appearance();
    let new_lang = i18n::resolve(cfg.language.as_deref());
    save(&path, &cfg).map_err(|err| err.to_string())?;
    let (fullscreen, queue, covers) = previous_display;
    if fullscreen != cfg.fullscreen {
        crate::desktop::taskbar::set_clear(cfg.fullscreen);
    }
    if queue != cfg.queue {
        crate::media::queue::set_enabled(cfg.queue);
    }
    if covers != cfg.queue_covers {
        crate::media::queue_art::set_enabled(cfg.queue_covers);
    }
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
        cfg.background = Some(Background { kind: BackgroundKind::Image, file: "old.webp".into() });
        let setting: Setting = serde_json::from_str(r#"{"key":"clearBackground","value":null}"#).unwrap();
        apply_setting(&mut cfg, setting);
        assert!(cfg.background.is_none());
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
        assert_eq!(cfg.lyric_appearance, LyricAppearance::default());
        assert_eq!(cfg.focus_appearance, FocusAppearance::default());
        assert_eq!(cfg.ambient_appearance, AmbientAppearance::default());
        assert!(cfg.motion_speed.is_empty());
    }

    #[test]
    fn edge_light_falls_back_field_by_field_without_losing_other_config() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");
        fs::write(&path, r##"{
            "background": {"kind": "image", "file": "cover.jpg"},
            "nickname": {"text": "orys"}, "language": "en", "edgeGlow": false,
            "scene_layouts": {"crown": {
                "vinyl": {"x": 0.3, "y": 0.4, "w": 0.5, "h": 0.6},
                "lyrics": {"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4}
            }},
            "edgeLight": {
                "preset": "future", "speed": "fast", "smoothness": null, "width": 1e999,
                "reactivity": [], "cornerRadius": 9, "idle": "breathe", "fpsCap": 90,
                "lapBars": 8.0, "tempoLock": true, "colourMode": "rainbow", "customColour": "#ABCDEF",
                "burst": 0.25, "futureField": {"value": 1e999}
            }
        }"##).unwrap();
        let cfg = load(&path);
        assert_eq!(cfg.background.unwrap().file, "cover.jpg");
        assert_eq!(cfg.nickname.text, "orys");
        assert_eq!(cfg.language.as_deref(), Some("en"));
        assert_eq!(cfg.scene_layouts["crown"].vinyl.x, 0.3);
        assert!(!cfg.edge_glow);
        assert_eq!(cfg.edge_light, EdgeLight {
            burst: 0.25, corner_radius: 0.12, lap_bars: 8.0, tempo_lock: true,
            custom_colour: "#abcdef".into(), ..EdgeLight::default()
        });
    }

    #[test]
    fn absent_or_non_object_edge_light_keeps_the_legacy_switch() {
        let legacy: Config = serde_json::from_str(r#"{"edgeGlow":false}"#).unwrap();
        assert!(!legacy.edge_glow);
        assert_eq!(legacy.edge_light, EdgeLight::default());
        for field in ["null", "false", r#""bad""#, "[1e999]", "1e999"] {
            let cfg: Config = serde_json::from_str(&format!(r#"{{"edgeGlow":false,"edgeLight":{field}}}"#)).unwrap();
            assert!(!cfg.edge_glow);
            assert_eq!(cfg.edge_light, EdgeLight::default());
        }
    }

    #[test]
    fn edge_light_matches_the_frontend_ranges() {
        let ranges: BTreeMap<String, serde_json::Value> =
            serde_json::from_str(include_str!("../tests/fixtures/edge_light_ranges.json")).unwrap();
        for (field, range) in ranges {
            for (bound, outside) in [("min", -1000), ("max", 1000)] {
                let cfg: Config = serde_json::from_value(serde_json::json!({
                    "edgeLight": { (field.clone()): outside }
                })).unwrap();
                let serialized = serde_json::to_value(cfg.edge_light).unwrap();
                assert_eq!(serialized[&field].as_f64(), range[bound].as_f64(), "{field} {bound}");
                assert!(serialized[&field].is_number());
            }
        }
    }

    #[test]
    fn edge_light_patches_merge_and_nonfinite_values_are_normalized_on_save() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");
        let mut cfg = Config { edge_glow: false, ..Config::default() };
        for json in [
            r#"{"key":"edgeLight","value":{"preset":"club","tempoLock":true,"lapBars":2,"speed":1.35}}"#,
            r##"{"value":{"preset":"custom","width":8,"customColour":"#xyz","fpsCap":30},"key":"edgeLight"}"##,
        ] {
            apply_setting(&mut cfg, serde_json::from_str(json).unwrap());
        }
        let expected = EdgeLight {
            tempo_lock: true, lap_bars: 2.0, speed: 1.35, width: 1.6, fps_cap: 30.0, ..EdgeLight::default()
        };
        assert_eq!(cfg.edge_light, expected);
        cfg.edge_light.length = f64::NAN;
        cfg.edge_light.softness = f64::INFINITY;
        save(&path, &cfg).unwrap();
        let serialized: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(serialized["edgeLight"], serde_json::to_value(&expected).unwrap());
        let saved = load(&path);
        assert!(!saved.edge_glow);
        assert_eq!(saved.edge_light, expected);
    }

    #[test]
    fn appearance_is_normalized_on_load_and_old_display_keys_are_preserved() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");
        fs::write(&path, r##"{
            "lyricAppearance": {
                "scale": 8, "lineSpacing": 0, "letterSpacing": -2, "weight": -1,
                "alignment": "invalid", "colour": "#FEDCBA", "accent": "red"
            },
            "focusAppearance": {
                "sungColour": "#000", "unsungLevel": 2, "glowStrength": -1
            },
            "ambientAppearance": { "blur": 999, "scrim": -1, "hold": 50 },
            "motionSpeed": { "focus": 4, "drift": 0, "metro": 1, "other": 1.2 },
            "queueCount": 99, "queue_covers": false, "edge_glow": false
        }"##).unwrap();
        let cfg = load(&path);
        let lyrics = cfg.lyric_appearance;
        assert_eq!((lyrics.scale, lyrics.line_spacing, lyrics.letter_spacing, lyrics.weight), (1.6, 0.75, -0.08, 100));
        assert_eq!(lyrics.alignment, LyricAlignment::Center);
        assert_eq!(lyrics.colour, "#fedcba");
        assert_eq!(lyrics.accent, LyricAppearance::default().accent);
        assert_eq!(cfg.focus_appearance.sung_colour, FocusAppearance::default().sung_colour);
        assert_eq!((cfg.focus_appearance.unsung_level, cfg.focus_appearance.glow_strength), (1.0, 0.0));
        assert_eq!(cfg.ambient_appearance, AmbientAppearance { blur: 100.0, scrim: 0.0, hold: 12.0, intro: true });
        assert_eq!(cfg.motion_speed, BTreeMap::from([("drift".into(), 0.5), ("focus".into(), 2.0)]));
        assert_eq!(cfg.queue_count, crate::media::queue::MAX_NEXT as i32);
        assert!(!cfg.queue_covers);
        assert!(!cfg.edge_glow);
    }

    #[test]
    fn malformed_new_values_preserve_layout_and_valid_siblings() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");
        fs::write(&path, r##"{
            "language": "en", "autostart": true, "scene": "crown",
            "lyrics": { "x": 0.4, "y": 0.2, "w": 0.3, "h": 0.7 },
            "lyricAppearance": { "scale": 1.3, "weight": "heavy", "colourMode": [], "colour": "#aabbcc" },
            "focusAppearance": { "followCover": 0, "sungColour": null, "glowStrength": 0.85 },
            "ambientAppearance": [],
            "motionSpeed": { "focus": null, "poster": "fast", "metro": 1.7 },
            "queueCount": "many", "queue": null, "queueCovers": false, "edgeGlow": "off"
        }"##).unwrap();
        let cfg = load(&path);
        assert_eq!(cfg.language.as_deref(), Some("en"));
        assert_eq!(cfg.scene.as_deref(), Some("crown"));
        assert!(cfg.autostart);
        assert_eq!(cfg.lyrics.x, 0.4);
        assert_eq!(cfg.lyric_appearance, LyricAppearance {
            scale: 1.3, colour: "#aabbcc".into(), ..LyricAppearance::default()
        });
        assert_eq!(cfg.focus_appearance, FocusAppearance { glow_strength: 0.85, ..FocusAppearance::default() });
        assert_eq!(cfg.ambient_appearance, AmbientAppearance::default());
        assert_eq!(cfg.motion_speed, BTreeMap::from([("metro".into(), 1.7)]));
        assert_eq!(cfg.queue_count, Config::default().queue_count);
        assert!(cfg.queue);
        assert!(!cfg.queue_covers);
        assert!(cfg.edge_glow);
    }

    #[test]
    fn out_of_range_numbers_preserve_valid_settings_on_load_and_save() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");
        fs::write(&path, r##"{
            "background": {"kind": "image", "file": "saved.jpg"},
            "nickname": {"text": "orys"}, "clock": {"enabled": true},
            "scene_layouts": {"crown": {
                "vinyl": {"x": 0.3, "y": 0.4, "w": 0.5, "h": 0.6},
                "lyrics": {"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4}
            }},
            "lyricAppearance": {"scale": 1e400, "colour": "#abcdef", "future": [1e400]},
            "focusAppearance": {"unsungLevel": -1e400, "glowStrength": 0.8},
            "ambientAppearance": {"blur": 1e400, "hold": 7},
            "motionSpeed": {"cinematic": 1e400, "focus": 1.5},
            "queueCount": 1e400, "queue": 1e400, "queueCovers": false, "edgeGlow": [1e400]
        }"##).unwrap();
        let cfg = load_for_update(&path).unwrap();
        assert_eq!(cfg.background.as_ref().unwrap().file, "saved.jpg");
        assert_eq!(cfg.nickname.text, "orys");
        assert!(cfg.clock.enabled);
        assert_eq!(cfg.scene_layouts["crown"].vinyl.x, 0.3);
        assert_eq!(cfg.lyric_appearance, LyricAppearance { colour: "#abcdef".into(), ..LyricAppearance::default() });
        assert_eq!(cfg.focus_appearance, FocusAppearance { glow_strength: 0.8, ..FocusAppearance::default() });
        assert_eq!(cfg.ambient_appearance, AmbientAppearance { hold: 7.0, ..AmbientAppearance::default() });
        assert_eq!(cfg.motion_speed, BTreeMap::from([("focus".into(), 1.5)]));
        assert_eq!(cfg.queue_count, Config::default().queue_count);
        assert!(cfg.queue);
        assert!(!cfg.queue_covers);
        assert!(cfg.edge_glow);
        save(&path, &cfg).unwrap();
        assert_eq!(load(&path), cfg);
    }

    #[test]
    fn malformed_legacy_fields_fall_back_without_losing_other_sections() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("config.json");
        fs::write(&path, r#"{
            "language": false, "vinyl": {"x": 1e400, "y": 0.2, "w": 0.3, "h": 0.4},
            "lyrics": {"x": 0.3, "y": 0.5, "w": 0.6, "h": 0.1},
            "lyricAppearance": {"scale": 1.5}, "nickname": {"text": "saved"}
        }"#).unwrap();
        let cfg = load_for_update(&path).unwrap();
        assert_eq!(cfg.language, None);
        assert_eq!(cfg.vinyl, Config::default().vinyl);
        assert_eq!(cfg.lyrics.y, 0.5);
        assert_eq!(cfg.lyric_appearance.scale, 1.5);
        assert_eq!(cfg.nickname.text, "saved");
    }

    #[test]
    fn invalid_ipc_colours_keep_the_current_custom_colours() {
        let mut cfg = Config::default();
        for setting in [
            Setting::LyricColour("#ABCDEF".into()),
            Setting::LyricAccent("#123456".into()),
            Setting::FocusSungColour("#C0FFEE".into()),
            Setting::FocusGlowColour("#FEDCBA".into()),
            Setting::EdgeLight(serde_json::json!({ "customColour": "#B0B0B0" })),
            Setting::LyricColour("red".into()),
            Setting::LyricAccent("#abc".into()),
            Setting::FocusSungColour("".into()),
            Setting::FocusGlowColour("blue".into()),
            Setting::EdgeLight(serde_json::json!({ "customColour": "red", "width": 1.4 })),
        ] {
            apply_setting(&mut cfg, setting);
        }
        cfg.normalize_appearance();
        assert_eq!(cfg.lyric_appearance.colour, "#abcdef");
        assert_eq!(cfg.lyric_appearance.accent, "#123456");
        assert_eq!(cfg.focus_appearance.sung_colour, "#c0ffee");
        assert_eq!(cfg.focus_appearance.glow_colour, "#fedcba");
        assert_eq!(cfg.edge_light.custom_colour, "#b0b0b0");
        assert_eq!(cfg.edge_light.width, 1.4);
    }

    #[test]
    fn setting_batch_round_trips_with_control_window_wire_names() {
        let settings: Vec<Setting> = serde_json::from_str(r##"[
            {"key":"lyricScale","value":1.4},
            {"key":"lyricAlignment","value":"right"},
            {"key":"lyricColourMode","value":"custom"},
            {"key":"lyricColour","value":"#aa55ff"},
            {"key":"focusFollowCover","value":false},
            {"key":"motionSpeed","value":{"style":"focus","speed":1.5}},
            {"key":"ambientIntro","value":false},
            {"key":"queueCount","value":0},
            {"key":"queueCovers","value":false}
        ]"##).unwrap();
        let mut cfg = Config::default();
        for setting in settings {
            apply_setting(&mut cfg, setting);
        }
        cfg.normalize_appearance();
        let sent = serde_json::to_value(cfg).unwrap();
        assert_eq!(sent["lyricAppearance"]["scale"], 1.4);
        assert_eq!(sent["lyricAppearance"]["alignment"], "right");
        assert_eq!(sent["lyricAppearance"]["colourMode"], "custom");
        assert_eq!(sent["lyricAppearance"]["colour"], "#aa55ff");
        assert_eq!(sent["focusAppearance"]["followCover"], false);
        assert_eq!(sent["motionSpeed"]["focus"], 1.5);
        assert_eq!(sent["ambientAppearance"]["intro"], false);
        assert_eq!(sent["queueCount"], 1);
        assert_eq!(sent["queueCovers"], false);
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
        assert!(load_for_update(&path).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{not json");
    }
}
