use tauri::AppHandle;
use windows::Win32::Globalization::GetUserDefaultUILanguage;

use crate::config;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Lang {
    Tr,
    En,
}

pub fn system_lang() -> Lang {
    // SAFETY: This Windows query takes no arguments and returns a LANGID by value.
    let langid = unsafe { GetUserDefaultUILanguage() };
    if langid & 0x3ff == 0x1f {
        Lang::Tr
    } else {
        Lang::En
    }
}

pub fn resolve(cfg_language: Option<&str>) -> Lang {
    match cfg_language {
        Some("tr") => Lang::Tr,
        Some("en") => Lang::En,
        _ => system_lang(),
    }
}

#[derive(Clone, Copy, Debug)]
pub enum Key {
    TrayOpen,
    TrayEdit,
    TrayPause,
    TrayResume,
    TrayQuit,
    EditorTitle,
    DialogImage,
    DialogVideo,
}

pub fn text(lang: Lang, key: Key) -> &'static str {
    match (lang, key) {
        (Lang::Tr, Key::TrayOpen) => "Orys Stage'i aç",
        (Lang::En, Key::TrayOpen) => "Open Orys Stage",
        (Lang::Tr, Key::TrayEdit) => "Düzenleme modu",
        (Lang::En, Key::TrayEdit) => "Edit layout",
        (Lang::Tr, Key::TrayPause) => "Duraklat",
        (Lang::En, Key::TrayPause) => "Pause",
        (Lang::Tr, Key::TrayResume) => "Devam et",
        (Lang::En, Key::TrayResume) => "Resume",
        (Lang::Tr, Key::TrayQuit) => "Çıkış",
        (Lang::En, Key::TrayQuit) => "Quit",
        (Lang::Tr, Key::EditorTitle) => "Orys Stage — Düzenleme",
        (Lang::En, Key::EditorTitle) => "Orys Stage — Edit layout",
        (Lang::Tr, Key::DialogImage) => "Görsel",
        (Lang::En, Key::DialogImage) => "Image",
        (_, Key::DialogVideo) => "Video",
    }
}

pub fn current(app: &AppHandle) -> Lang {
    resolve(config::get_config(app.clone()).language.as_deref())
}

#[tauri::command]
pub fn system_language() -> String {
    match system_lang() {
        Lang::Tr => "tr",
        Lang::En => "en",
    }
    .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_language_overrides_windows() {
        assert_eq!(resolve(Some("tr")), Lang::Tr);
        assert_eq!(resolve(Some("en")), Lang::En);
    }

    #[test]
    fn missing_or_unsupported_language_follows_windows() {
        let system = system_lang();
        assert_eq!(resolve(None), system);
        assert_eq!(resolve(Some("garbage")), system);
    }
}
