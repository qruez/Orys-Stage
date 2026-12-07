//! System tray icon and the editor and control window lifecycle.

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, Wry,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_autostart::ManagerExt;

use crate::{
    desktop::{taskbar, workerw},
    i18n::{self, Key, Lang, text},
};

/// Label for the pause item, which flips between the two states.
pub fn pause_label(lang: Lang, paused: bool) -> &'static str {
    text(lang, if paused { Key::TrayResume } else { Key::TrayPause })
}

pub struct TrayItems {
    open: MenuItem<Wry>,
    edit: MenuItem<Wry>,
    pause: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    pub(crate) manual: Arc<AtomicBool>,
}

pub fn build(app: &AppHandle, manual: Arc<AtomicBool>) -> tauri::Result<()> {
    let lang = i18n::current(app);
    let open = MenuItem::with_id(app, "open", text(lang, Key::TrayOpen), true, None::<&str>)?;
    let edit = MenuItem::with_id(app, "edit", text(lang, Key::TrayEdit), true, None::<&str>)?;
    let pause = MenuItem::with_id(
        app,
        "pause",
        pause_label(lang, manual.load(Ordering::Relaxed)),
        true,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", text(lang, Key::TrayQuit), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &edit, &pause, &separator, &quit_item])?;

    let mut tray = TrayIconBuilder::with_id("orystify")
        .tooltip("Orys Stage")
        .menu(&menu)
        // Left click opens the window; the menu stays on right click.
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                open_control(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => open_control(app),
            "edit" => open_editor(app),
            "pause" => {
                if let Some(items) = app.try_state::<TrayItems>() {
                    let paused = !items.manual.fetch_xor(true, Ordering::SeqCst);
                    set_item_text(&items.pause, pause_label(i18n::current(app), paused));
                    let _ = app.emit("manual-pause", paused);
                }
            }
            "quit" => quit(app),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    app.manage(TrayItems { open, edit, pause, quit: quit_item, manual });
    Ok(())
}

fn set_item_text(item: &MenuItem<Wry>, label: &str) {
    if let Err(err) = item.set_text(label) {
        log::warn!("Could not update tray item {:?} ({err})", item.id());
    }
}

pub fn relabel(app: &AppHandle, lang: Lang, paused: bool) {
    if let Some(items) = app.try_state::<TrayItems>() {
        set_item_text(&items.open, text(lang, Key::TrayOpen));
        set_item_text(&items.edit, text(lang, Key::TrayEdit));
        set_item_text(&items.pause, pause_label(lang, paused));
        set_item_text(&items.quit, text(lang, Key::TrayQuit));
    }
    if let Some(editor) = app.get_webview_window("editor")
        && let Err(err) = editor.set_title(text(lang, Key::EditorTitle))
    {
        log::warn!("Could not update the editor title ({err})");
    }
}

fn quit(app: &AppHandle) {
    taskbar::set_clear(false);
    workerw::restore_wallpaper();
    app.exit(0);
}

/// The control window is created on demand and destroyed on close, like the editor.
pub fn open_control(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("control") {
        let _ = window.unminimize();
        let _ = window.set_focus();
        return;
    }
    // Built off the calling thread, for the same reason as the editor.
    let app = app.clone();
    std::thread::spawn(move || {
        let built = WebviewWindowBuilder::new(&app, "control", WebviewUrl::App("control.html".into()))
            .title("Orys Stage")
            .inner_size(560.0, 740.0)
            .min_inner_size(420.0, 560.0)
            .center()
            .resizable(true)
            .maximizable(false)
            .decorations(false)
            .shadow(true)
            .focused(true)
            .build();
        if let Err(err) = built {
            log::warn!("Could not open the control window ({err})");
        }
    });
}

#[tauri::command]
pub fn close_control(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("control") {
        window.destroy().map_err(|err| err.to_string())?;
    }
    Ok(())
}

/// The editor is created on demand and destroyed on close, so its WebView2
/// renderer does not sit in memory while the wallpaper runs.
pub fn open_editor(app: &AppHandle) {
    if let Some(editor) = app.get_webview_window("editor") {
        let _ = app.emit_to("editor", "editor-open", ());
        let _ = editor.set_focus();
        return;
    }
    // Built off the calling thread: WebView2 needs the main thread's message loop to
    // finish creating the page, and building from inside a handler on that thread
    // leaves the window stuck on a blank page.
    let app = app.clone();
    std::thread::spawn(move || {
        let lang = i18n::current(&app);
        let built = WebviewWindowBuilder::new(&app, "editor", WebviewUrl::App("editor.html".into()))
            .title(text(lang, Key::EditorTitle))
            .fullscreen(true)
            .always_on_top(true)
            .decorations(false)
            .skip_taskbar(true)
            .focused(true)
            .build();
        if let Err(err) = built {
            log::warn!("Could not open the editor ({err})");
        }
    });
}

#[tauri::command]
pub fn close_editor(app: AppHandle) {
    if let Some(editor) = app.get_webview_window("editor") {
        let _ = editor.close();
    }
}

#[tauri::command]
pub fn show_editor(app: AppHandle) {
    open_editor(&app);
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    quit(&app);
}

#[tauri::command]
pub fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let launcher = app.autolaunch();
    let result = if enabled { launcher.enable() } else { launcher.disable() };
    result.map_err(|err| err.to_string())?;
    crate::config::update(&app, |cfg| cfg.autostart = enabled)?;
    Ok(enabled)
}

#[tauri::command]
pub fn get_manual_pause(state: State<'_, Arc<AtomicBool>>) -> bool {
    state.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn set_manual_pause(app: AppHandle, state: State<'_, Arc<AtomicBool>>, paused: bool) {
    state.store(paused, Ordering::Relaxed);
    if let Some(items) = app.try_state::<TrayItems>() {
        set_item_text(&items.pause, pause_label(i18n::current(&app), paused));
    }
    let _ = app.emit("manual-pause", paused);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pause_label_flips_with_state() {
        assert_eq!(pause_label(Lang::Tr, false), "Duraklat");
        assert_eq!(pause_label(Lang::Tr, true), "Devam et");
        assert_eq!(pause_label(Lang::En, false), "Pause");
        assert_eq!(pause_label(Lang::En, true), "Resume");
    }
}
