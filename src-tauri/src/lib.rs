pub mod audio;
pub mod background;
pub mod config;
pub mod desktop;
pub mod i18n;
pub mod logging;
pub mod lyrics;
pub mod media;
pub mod app_id;
pub mod power;
pub mod tray;

use desktop::workerw;
use std::{
    sync::{Arc, atomic::AtomicBool},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager, RunEvent, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::{
    Foundation::{HWND, RECT},
    UI::WindowsAndMessaging::{GetWindowRect, IsWindow},
};

/// Passed by the Windows autostart entry, so a login start stays quietly in the tray.
const AUTOSTART_FLAG: &str = "--autostart";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let previous_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        workerw::restore_wallpaper();
        previous_hook(info);
    }));

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![AUTOSTART_FLAG]),
        ))
        .setup(|app| {
            if let Ok(dir) = app.path().app_log_dir() {
                logging::init(&dir);
            }
            log::info!("Orys Stage {} starting", env!("CARGO_PKG_VERSION"));
            if let Some(wallpaper) = app.get_webview_window("wallpaper") {
                if let Some(hwnd) = attach_and_show(&wallpaper, true) {
                    watch_desktop(app.handle().clone(), hwnd.0 as isize);
                }
            } else {
                log::warn!("The wallpaper window is missing");
            }

            let manual = Arc::new(AtomicBool::new(false));
            app.manage(Arc::clone(&manual));
            if let Err(err) = tray::build(app.handle(), Arc::clone(&manual)) {
                log::warn!("Could not create the tray icon ({err})");
            }
            power::occlusion::start(app.handle().clone(), manual);
            // Started with Windows: stay in the tray. Started by hand: show the window.
            if std::env::args().any(|arg| arg == AUTOSTART_FLAG) {
                log::info!("Started with Windows");
            } else {
                tray::open_control(app.handle());
            }
            // Older autostart entries lack the flag; re-register so they carry it.
            {
                use tauri_plugin_autostart::ManagerExt;
                let launcher = app.autolaunch();
                if launcher.is_enabled().unwrap_or(false) && let Err(err) = launcher.enable() {
                    log::warn!("Could not refresh the autostart entry ({err})");
                }
            }
            if let Ok(dir) = app.path().resource_dir()
                && dir.join("orystify_tap.dll").exists()
            {
                desktop::taskbar::set_dll_dir(&dir);
            }
            if config::load(&config::config_path(app.handle())).fullscreen {
                desktop::taskbar::set_clear(true);
            }
            media::smtc::start(app.handle().clone());
            {
                let saved = config::load(&config::config_path(app.handle()));
                media::queue::set_enabled(saved.queue);
                media::queue_art::set_enabled(saved.queue_covers);
            }
            media::queue::start(app.handle().clone());
            audio::capture::start(app.handle().clone());
            desktop::pointer::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            background::pick_background,
            background::background_dir,
            config::get_config,
            config::save_layout,
            config::reset_layout,
            config::set_setting,
            config::set_settings,
            i18n::system_language,
            media::smtc::request_media_snapshot,
            media::smtc::read_cover,
            desktop::pointer::set_pointer_zone,
            media::control::media_toggle,
            media::control::media_next,
            media::control::media_previous,
            media::control::media_seek,
            audio::volume::get_spotify_volume,
            audio::volume::set_spotify_volume,
            power::occlusion::request_pause_state,
            tray::set_manual_pause,
            tray::get_manual_pause,
            tray::close_control,
            tray::close_editor,
            tray::show_editor,
            tray::quit_app,
            tray::get_autostart,
            tray::set_autostart
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_, event| match event {
            // `code: None` means the last window closed on its own, e.g. Explorer
            // destroyed our desktop child window while restarting. Stay alive so the
            // desktop watcher can recreate it; only an explicit exit (tray Quit) ends.
            RunEvent::ExitRequested { code: None, api, .. } => {
                log::info!("Last window closed; staying alive for the desktop watcher");
                api.prevent_exit();
            }
            RunEvent::ExitRequested { .. } | RunEvent::Exit => {
                desktop::taskbar::set_clear(false);
                workerw::restore_wallpaper();
            }
            _ => {}
        });
}

/// `fallback_show`: on first start, show a failed attach as a normal window so the
/// user sees something; when recreating after an Explorer restart, stay hidden and
/// let the watcher retry once Explorer is ready.
fn attach_and_show(wallpaper: &WebviewWindow, fallback_show: bool) -> Option<HWND> {
    // Tauri and this crate use different versions of the Windows bindings.
    let hwnd = wallpaper
        .hwnd()
        .map(|hwnd| HWND(hwnd.0))
        .inspect_err(|err| log::warn!("Could not get the wallpaper window handle ({err})"))
        .ok();
    let attached = hwnd.filter(|&hwnd| {
        workerw::attach(hwnd)
            .inspect_err(|err| log::warn!("Could not attach wallpaper to Explorer ({err})"))
            .is_ok()
    });

    // attach() already shows the window (SWP_SHOWWINDOW) in the right z-order.
    // Calling tao's show() on top of that would re-raise it above the desktop
    // icons and reapply top-level styles, so only a failed attach falls back to it.
    if attached.is_none()
        && fallback_show
        && let Err(err) = wallpaper.show()
    {
        log::warn!("Could not show the wallpaper window ({err})");
    }
    hwnd
}

fn watch_desktop(app: AppHandle, mut handle: isize) {
    if let Err(err) = thread::Builder::new()
        .name("wallpaper-desktop".into())
        .spawn(move || {
            // Window and monitor rects must come from the same DPI context, or the
            // refit check would see a mismatch on scaled displays and loop forever.
            let _dpi = workerw::DpiAwareness::per_monitor();
            let mut generation = 0u32;
            loop {
                thread::sleep(Duration::from_secs(2));
                if workerw::has_desktop_parent(HWND(handle as _)) {
                    // Still attached: refit if the resolution, scaling or monitor
                    // layout changed, so the wallpaper covers the whole screen again.
                    let mut rect = RECT::default();
                    let monitor = workerw::primary_monitor_rect();
                    let buried = workerw::is_buried(HWND(handle as _));
                    let refit = unsafe { GetWindowRect(HWND(handle as _), &mut rect) }.is_ok()
                        && workerw::needs_refit(rect, monitor);
                    if buried || refit {
                        if buried {
                            log::info!("Explorer covered the wallpaper; moving it back under the icons");
                        } else {
                            log::info!("Screen changed; refitting the wallpaper");
                        }
                        let _ = app.run_on_main_thread(move || {
                            if let Err(err) = workerw::attach(HWND(handle as _)) {
                                log::warn!("Could not refit the wallpaper ({err})");
                            }
                        });
                    }
                    continue;
                }

                let (wallpaper, recreated) = match live_wallpaper(&app) {
                    Some(wallpaper) => (wallpaper, false),
                    None => {
                        // Explorer destroyed our child window (e.g. it restarted), but
                        // Tauri may still hold the dead handle: drop it, build a new one.
                        generation += 1;
                        log::info!("Wallpaper window lost; recreating it");
                        match recreate_wallpaper(&app, generation) {
                            Ok(wallpaper) => (wallpaper, true),
                            Err(err) => {
                                log::warn!("Could not recreate the wallpaper window ({err})");
                                continue;
                            }
                        }
                    }
                };
                let Ok(hwnd) = wallpaper.hwnd() else {
                    continue;
                };
                handle = hwnd.0 as isize;
                if app
                    .run_on_main_thread(move || {
                        if recreated {
                            attach_and_show(&wallpaper, false);
                        } else {
                            let hwnd = HWND(handle as _);
                            if (unsafe { IsWindow(Some(hwnd)).as_bool() })
                                && !workerw::has_desktop_parent(hwnd)
                                && let Err(err) = workerw::attach(hwnd)
                            {
                                log::warn!("Could not reattach wallpaper to Explorer ({err})");
                            }
                        }
                    })
                    .is_err()
                {
                    break;
                }
            }
        })
    {
        log::warn!("Could not start the wallpaper desktop watcher ({err})");
    }
}

/// The wallpaper window whose native handle is still alive, if any. Stale
/// windows (handle destroyed by Explorer) are destroyed on the Tauri side.
fn live_wallpaper(app: &AppHandle) -> Option<WebviewWindow> {
    let mut live = None;
    for (label, window) in app.webview_windows() {
        if !label.starts_with("wallpaper") {
            continue;
        }
        let alive = window
            .hwnd()
            .is_ok_and(|hwnd| unsafe { IsWindow(Some(HWND(hwnd.0))) }.as_bool());
        if alive {
            live = Some(window);
        } else {
            let _ = window.destroy();
        }
    }
    live
}

fn recreate_wallpaper(app: &AppHandle, generation: u32) -> anyhow::Result<WebviewWindow> {
    // A fresh label avoids colliding with a dead window Tauri has not released yet.
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "wallpaper")
        .ok_or_else(|| anyhow::anyhow!("The wallpaper window configuration is missing"))?
        .clone();
    config.label = format!("wallpaper-{generation}");
    Ok(WebviewWindowBuilder::from_config(app, &config)?.build()?)
}
