use crate::desktop::workerw::{DpiAwareness, primary_monitor_info, window_class};
use std::{
    process,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, RECT},
        Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute},
        System::RemoteDesktop::{
            WTS_CURRENT_SERVER_HANDLE, WTS_CURRENT_SESSION, WTS_SESSIONSTATE_LOCK, WTSFreeMemory,
            WTSINFOEXW, WTSQuerySessionInformationW, WTSSessionInfoEx,
        },
        UI::WindowsAndMessaging::{
            EnumWindows, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
            IsZoomed,
        },
    },
    core::{BOOL, PWSTR},
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RectI {
    pub l: i32,
    pub t: i32,
    pub r: i32,
    pub b: i32,
}

impl RectI {
    fn covers(self, area: Self, slack: i32) -> bool {
        self.l <= area.l.saturating_add(slack)
            && self.t <= area.t.saturating_add(slack)
            && self.r >= area.r.saturating_sub(slack)
            && self.b >= area.b.saturating_sub(slack)
    }
}

impl From<RECT> for RectI {
    fn from(rect: RECT) -> Self {
        Self {
            l: rect.left,
            t: rect.top,
            r: rect.right,
            b: rect.bottom,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct WinInfo {
    pub rect: RectI,
    pub minimized: bool,
    pub maximized: bool,
    pub is_shell: bool,
    pub cloaked: bool,
}

pub fn should_pause(
    monitor: RectI,
    work_area: RectI,
    windows: &[WinInfo],
    session_locked: bool,
    display_off: bool,
) -> bool {
    session_locked || display_off || covering_window(monitor, work_area, windows).is_some()
}

/// Index of the first window that hides the wallpaper, if any.
pub fn covering_window(monitor: RectI, work_area: RectI, windows: &[WinInfo]) -> Option<usize> {
    const MAXIMIZED_EDGE_SLACK: i32 = 16;

    windows.iter().position(|window| {
        !window.minimized
            && !window.cloaked
            && !window.is_shell
            && (window.rect.covers(monitor, 0)
                || (window.maximized && window.rect.covers(work_area, MAXIMIZED_EDGE_SLACK)))
    })
}

pub fn start(app: AppHandle, manual: Arc<AtomicBool>) {
    if let Err(err) = thread::Builder::new()
        .name("wallpaper-occlusion".into())
        .spawn(move || {
            let _dpi = DpiAwareness::per_monitor();
            let mut was_paused = false;
            loop {
                thread::sleep(Duration::from_secs(1));
                let reason = auto_pause_reason()
                    .or_else(|| manual.load(Ordering::Relaxed).then(|| "manual".to_owned()));
                let paused = reason.is_some();
                if paused != was_paused {
                    was_paused = paused;
                    PAUSED.store(paused, Ordering::Relaxed);
                    let event = if paused { "pause" } else { "resume" };
                    log::info!("Wallpaper {event} ({})", reason.as_deref().unwrap_or("desktop visible"));
                    if let Err(err) = app.emit(event, ()) {
                        log::warn!("Could not emit wallpaper {event} event ({err})");
                    }
                }
            }
        })
    {
        log::warn!("Could not start the wallpaper occlusion thread ({err})");
    }
}

/// Latest pause state, so a (re)loaded wallpaper page can ask for it instead of
/// waiting for the next transition.
static PAUSED: AtomicBool = AtomicBool::new(false);

/// Whether the wallpaper is currently hidden (fullscreen app, locked session, manual).
pub fn is_paused() -> bool {
    PAUSED.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn request_pause_state(app: AppHandle) {
    let event = if PAUSED.load(Ordering::Relaxed) { "pause" } else { "resume" };
    if let Err(err) = app.emit(event, ()) {
        log::warn!("Could not emit wallpaper {event} event ({err})");
    }
}

/// Why the wallpaper should pause right now, or None when it is visible.
fn auto_pause_reason() -> Option<String> {
    if session_locked() {
        return Some("session locked".into());
    }
    let info = primary_monitor_info().ok()?;
    let mut scan = WindowScan {
        monitor: info.rcMonitor.into(),
        own_pid: process::id(),
        windows: Vec::new(),
        classes: Vec::new(),
    };
    let _ = unsafe {
        EnumWindows(
            Some(collect_window),
            LPARAM((&mut scan as *mut WindowScan) as isize),
        )
    };
    // Display power state is available through power notifications. This poll assumes the display is on.
    covering_window(scan.monitor, info.rcWork.into(), &scan.windows)
        .map(|i| format!("covered by window class {}", scan.classes[i]))
}

struct WindowScan {
    monitor: RectI,
    own_pid: u32,
    windows: Vec<WinInfo>,
    classes: Vec<String>,
}

unsafe extern "system" fn collect_window(hwnd: HWND, context: LPARAM) -> BOOL {
    // EnumWindows calls this synchronously while the scan state is alive.
    let scan = unsafe { &mut *(context.0 as *mut WindowScan) };
    let mut pid = 0;
    let mut rect = RECT::default();
    unsafe {
        if !IsWindowVisible(hwnd).as_bool()
            || GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0
            || pid == scan.own_pid
            || GetWindowRect(hwnd, &mut rect).is_err()
        {
            return true.into();
        }
    }
    let rect = RectI::from(rect);
    let monitor = scan.monitor;
    if rect.l >= monitor.r || rect.r <= monitor.l || rect.t >= monitor.b || rect.b <= monitor.t {
        return true.into();
    }

    let mut cloak_flags = 0u32;
    unsafe {
        let _ = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloak_flags as *mut u32).cast(),
            size_of::<u32>() as u32,
        );
    }
    let class = window_class(hwnd);
    scan.windows.push(WinInfo {
        rect,
        minimized: unsafe { IsIconic(hwnd).as_bool() },
        maximized: unsafe { IsZoomed(hwnd).as_bool() },
        is_shell: matches!(
            class.as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        ),
        cloaked: cloak_flags != 0,
    });
    scan.classes.push(class);
    true.into()
}

fn session_locked() -> bool {
    let mut buffer = PWSTR::null();
    let mut bytes = 0;
    let result = unsafe {
        WTSQuerySessionInformationW(
            Some(WTS_CURRENT_SERVER_HANDLE),
            WTS_CURRENT_SESSION,
            WTSSessionInfoEx,
            &mut buffer,
            &mut bytes,
        )
    };
    if result.is_err() || buffer.is_null() {
        return false;
    }

    unsafe {
        let locked = if bytes as usize >= size_of::<WTSINFOEXW>() {
            let info = buffer.0.cast::<WTSINFOEXW>().read_unaligned();
            info.Level == 1
                && info.Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_LOCK as i32
        } else {
            false
        };
        WTSFreeMemory(buffer.0.cast());
        locked
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MONITOR: RectI = RectI {
        l: 0,
        t: 0,
        r: 1920,
        b: 1080,
    };
    const WORK_AREA: RectI = RectI { b: 1040, ..MONITOR };

    fn window(rect: RectI) -> WinInfo {
        WinInfo {
            rect,
            minimized: false,
            maximized: false,
            is_shell: false,
            cloaked: false,
        }
    }

    fn pauses(window: WinInfo) -> bool {
        should_pause(MONITOR, WORK_AREA, &[window], false, false)
    }

    #[test]
    fn fullscreen_window_pauses() {
        assert!(pauses(window(MONITOR)));
    }

    #[test]
    fn maximized_covering_work_area_pauses() {
        assert!(pauses(WinInfo {
            maximized: true,
            ..window(WORK_AREA)
        }));
    }

    #[test]
    fn maximized_with_8px_overhang_pauses() {
        let overhang = RectI {
            l: -8,
            t: -8,
            r: 1928,
            b: 1048,
        };
        assert!(pauses(WinInfo {
            maximized: true,
            ..window(overhang)
        }));
    }

    #[test]
    fn maximized_work_area_slack_is_limited_per_edge() {
        for (inset, expected) in [(16, true), (17, false)] {
            let rect = RectI {
                l: inset,
                ..WORK_AREA
            };
            assert_eq!(
                pauses(WinInfo {
                    maximized: true,
                    ..window(rect)
                }),
                expected
            );
        }
    }

    #[test]
    fn non_maximized_window_covering_only_work_area_runs() {
        assert!(!pauses(window(WORK_AREA)));
    }

    #[test]
    fn half_screen_window_runs() {
        assert!(!pauses(window(RectI { r: 960, ..MONITOR })));
    }

    #[test]
    fn minimized_ignored() {
        assert!(!pauses(WinInfo {
            minimized: true,
            ..window(MONITOR)
        }));
    }

    #[test]
    fn cloaked_ignored() {
        assert!(!pauses(WinInfo {
            cloaked: true,
            ..window(MONITOR)
        }));
    }

    #[test]
    fn shell_window_ignored() {
        assert!(!pauses(WinInfo {
            is_shell: true,
            ..window(MONITOR)
        }));
    }

    #[test]
    fn locked_pauses() {
        assert!(should_pause(MONITOR, WORK_AREA, &[], true, false));
    }

    #[test]
    fn display_off_pauses() {
        assert!(should_pause(MONITOR, WORK_AREA, &[], false, true));
    }

    #[test]
    fn empty_runs() {
        assert!(!should_pause(MONITOR, WORK_AREA, &[], false, false));
    }
}
