//! Mouse input for the wallpaper widget.
//!
//! The wallpaper window sits under the desktop icons, so Windows never gives it the mouse.
//! A low-level mouse hook watches the pointer instead. While the desktop is what is under
//! the pointer and the pointer is over the widget (a rectangle the page reports), the events
//! are sent to the page as `desktop-pointer` and swallowed, so the widget behaves like a
//! window lying on the desktop. Everything else passes through untouched.

use std::{
    sync::{
        Mutex, OnceLock, PoisonError,
        atomic::{AtomicBool, Ordering},
        mpsc::{Sender, channel},
    },
    thread,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::{
    Foundation::{LPARAM, LRESULT, POINT, WPARAM},
    UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GA_ROOT, GetAncestor, GetClassNameW, GetMessageW, MSG,
        MSLLHOOKSTRUCT, SetWindowsHookExW, TranslateMessage, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_LBUTTONUP,
        WM_MOUSEMOVE, WindowFromPoint,
    },
};

/// The widget's rectangle as fractions of the wallpaper window (what the page knows).
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Zone {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// The zone in screen pixels, with the window it was measured against.
#[derive(Clone, Copy)]
struct ScreenZone {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    window_left: i32,
    window_top: i32,
    window_width: f64,
    window_height: f64,
}

#[derive(Serialize, Clone, Copy)]
struct PointerEvent {
    kind: &'static str,
    /// Position as a fraction of the wallpaper window; may leave 0..1 while dragging.
    x: f64,
    y: f64,
}

static ZONE: Mutex<Option<ScreenZone>> = Mutex::new(None);
/// A press started inside the zone: moves and the release follow it wherever it goes.
static DRAGGING: AtomicBool = AtomicBool::new(false);
static HOVERING: AtomicBool = AtomicBool::new(false);
static SENDER: OnceLock<Sender<PointerEvent>> = OnceLock::new();

fn is_desktop_at(point: POINT) -> bool {
    // SAFETY: plain window lookups from the hook thread.
    unsafe {
        let hwnd = WindowFromPoint(point);
        if hwnd.0.is_null() {
            return false;
        }
        let root = GetAncestor(hwnd, GA_ROOT);
        let mut name = [0u16; 32];
        let len = GetClassNameW(if root.0.is_null() { hwnd } else { root }, &mut name);
        let class = String::from_utf16_lossy(&name[..usize::try_from(len).unwrap_or(0)]);
        class == "Progman" || class == "WorkerW"
    }
}

fn send(zone: &ScreenZone, point: POINT, kind: &'static str) {
    let Some(sender) = SENDER.get() else { return };
    let x = (f64::from(point.x - zone.window_left)) / zone.window_width;
    let y = (f64::from(point.y - zone.window_top)) / zone.window_height;
    let _ = sender.send(PointerEvent { kind, x, y });
}

unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let message = u32::try_from(wparam.0).unwrap_or(0);
        // SAFETY: for WH_MOUSE_LL, lparam points at a MSLLHOOKSTRUCT for this call.
        let point = unsafe { (*(lparam.0 as *const MSLLHOOKSTRUCT)).pt };
        let zone = ZONE.try_lock().ok().and_then(|guard| *guard);
        if let Some(zone) = zone {
            let dragging = DRAGGING.load(Ordering::Relaxed);
            let inside = point.x >= zone.left && point.x < zone.right && point.y >= zone.top && point.y < zone.bottom;
            match message {
                WM_MOUSEMOVE => {
                    if dragging {
                        send(&zone, point, "move");
                    } else if inside && is_desktop_at(point) {
                        HOVERING.store(true, Ordering::Relaxed);
                        send(&zone, point, "move");
                    } else if HOVERING.swap(false, Ordering::Relaxed) {
                        send(&zone, point, "leave");
                    }
                }
                WM_LBUTTONDOWN if inside && is_desktop_at(point) => {
                    DRAGGING.store(true, Ordering::Relaxed);
                    send(&zone, point, "down");
                    // Swallowed: the desktop under the widget must not see the press.
                    return LRESULT(1);
                }
                WM_LBUTTONUP if dragging => {
                    DRAGGING.store(false, Ordering::Relaxed);
                    send(&zone, point, "up");
                    return LRESULT(1);
                }
                _ => {}
            }
        } else if HOVERING.swap(false, Ordering::Relaxed) {
            DRAGGING.store(false, Ordering::Relaxed);
        }
    }
    // SAFETY: passing the call on unchanged.
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

/// Starts the hook thread and the thread that forwards its events to the page.
pub fn start(app: AppHandle) {
    let (sender, receiver) = channel::<PointerEvent>();
    if SENDER.set(sender).is_err() {
        return;
    }
    thread::Builder::new()
        .name("pointer-forward".into())
        .spawn(move || {
            for event in receiver {
                let _ = app.emit("desktop-pointer", event);
            }
        })
        .ok();
    thread::Builder::new()
        .name("pointer-hook".into())
        .spawn(|| {
            // SAFETY: the hook lives as long as this thread, which pumps messages for it.
            unsafe {
                if let Err(err) = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), None, 0) {
                    log::warn!("Could not hook the mouse for the desktop widget ({err})");
                    return;
                }
                let mut message = MSG::default();
                while GetMessageW(&mut message, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
            }
        })
        .ok();
}

/// The page reports where the widget is (or `null` when it is hidden).
#[tauri::command]
pub fn set_pointer_zone(app: AppHandle, zone: Option<Zone>) {
    let screen = zone.and_then(|zone| {
        let window = app.webview_windows().into_iter().find(|(label, _)| label.starts_with("wallpaper"))?.1;
        let position = window.outer_position().ok()?;
        let size = window.outer_size().ok()?;
        let (width, height) = (f64::from(size.width), f64::from(size.height));
        Some(ScreenZone {
            left: position.x + (zone.x * width).round() as i32,
            top: position.y + (zone.y * height).round() as i32,
            right: position.x + ((zone.x + zone.w) * width).round() as i32,
            bottom: position.y + ((zone.y + zone.h) * height).round() as i32,
            window_left: position.x,
            window_top: position.y,
            window_width: width.max(1.0),
            window_height: height.max(1.0),
        })
    });
    if screen.is_none() {
        DRAGGING.store(false, Ordering::Relaxed);
    }
    *ZONE.lock().unwrap_or_else(PoisonError::into_inner) = screen;
}
