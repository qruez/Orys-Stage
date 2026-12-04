use windows::{
    Win32::{
        Foundation::{
            COLORREF, E_FAIL, ERROR_SUCCESS, GetLastError, HWND, LPARAM, MAX_PATH, POINT, RECT,
            SetLastError, WPARAM,
        },
        Graphics::Gdi::{
            GetMonitorInfoW, MONITOR_DEFAULTTOPRIMARY, MONITORINFO, MonitorFromPoint,
            ScreenToClient,
        },
        UI::{
            HiDpi::{
                DPI_AWARENESS_CONTEXT, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
                SetThreadDpiAwarenessContext,
            },
            WindowsAndMessaging::{
                EnumWindows, FindWindowExW, FindWindowW, GA_PARENT, GW_HWNDLAST, GW_HWNDPREV, GWL_EXSTYLE,
                GWL_STYLE, GetAncestor, GetClassNameW, GetDesktopWindow, GetWindow, GetWindowLongW,
                HWND_BOTTOM, IsWindow, LWA_ALPHA, SMTO_NORMAL, SPI_GETDESKWALLPAPER,
                SPI_SETDESKWALLPAPER, SWP_FRAMECHANGED, SWP_NOACTIVATE,
                SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SendMessageTimeoutW,
                SetLayeredWindowAttributes, SetParent, SetWindowLongW, SetWindowPos,
                SystemParametersInfoW, WINDOW_LONG_PTR_INDEX, WS_CAPTION, WS_CHILD, WS_EX_LAYERED,
                WS_POPUP,
            },
        },
    },
    core::{BOOL, Error, PCWSTR, Result, w},
};

#[derive(Debug, PartialEq)]
pub enum Layout {
    Modern24H2,
    Legacy,
}

pub fn pick_layout(progman_has_workerw_child: bool, legacy_workerw_found: bool) -> Option<Layout> {
    if progman_has_workerw_child {
        Some(Layout::Modern24H2)
    } else if legacy_workerw_found {
        Some(Layout::Legacy)
    } else {
        None
    }
}

pub fn attach(hwnd: HWND) -> Result<()> {
    let progman = unsafe { FindWindowW(w!("Progman"), PCWSTR::null())? };
    for wparam in [0xD, 0] {
        // A host may already exist even if one of these messages times out.
        unsafe {
            SendMessageTimeoutW(
                progman,
                0x052C,
                WPARAM(wparam),
                LPARAM(1),
                SMTO_NORMAL,
                1000,
                None,
            )
        };
    }
    let layout = attach_to_desktop(hwnd, progman)?;
    log::info!("Wallpaper attached using the {layout:?} desktop layout");
    Ok(())
}

fn attach_to_desktop(hwnd: HWND, progman: HWND) -> Result<Layout> {
    let _dpi = DpiAwareness::per_monitor();
    let modern_worker =
        unsafe { FindWindowExW(Some(progman), None, w!("WorkerW"), PCWSTR::null()) }.ok();
    let legacy_worker = if modern_worker.is_none() {
        find_legacy_worker()
    } else {
        None
    };
    let (layout, parent, icons) = match (
        pick_layout(modern_worker.is_some(), legacy_worker.is_some()),
        legacy_worker,
    ) {
        (Some(Layout::Modern24H2), _) => {
            let icons = unsafe {
                FindWindowExW(Some(progman), None, w!("SHELLDLL_DefView"), PCWSTR::null())?
            };
            (Layout::Modern24H2, progman, Some(icons))
        }
        (Some(Layout::Legacy), Some(worker)) => (Layout::Legacy, worker, None),
        _ => return Err(Error::new(E_FAIL, "Explorer wallpaper host was not found")),
    };

    let monitor = primary_monitor_info()?.rcMonitor;
    let mut origin = POINT {
        x: monitor.left,
        y: monitor.top,
    };
    // The parent can begin at the virtual screen origin on multi-monitor systems.
    unsafe { ScreenToClient(parent, &mut origin).ok() }.map_err(|e| step("ScreenToClient", e))?;
    let previous_parent = unsafe { GetAncestor(hwnd, GA_PARENT) };
    let previous_style = unsafe { GetWindowLongW(hwnd, GWL_STYLE) };
    let previous_ex_style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) };
    let child_style = (previous_style as u32 | WS_CHILD.0) & !(WS_POPUP | WS_CAPTION).0;
    set_window_style(hwnd, GWL_STYLE, child_style as i32).map_err(|e| step("set child style", e))?;

    let needs_layered_style =
        modern_worker.is_some() && previous_ex_style as u32 & WS_EX_LAYERED.0 == 0;
    let placement = (|| {
        if needs_layered_style {
            // Progman's raised desktop composites layered child windows.
            set_window_style(
                hwnd,
                GWL_EXSTYLE,
                (previous_ex_style as u32 | WS_EX_LAYERED.0) as i32,
            )
            .and_then(|_| unsafe { SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA) })
            // Not fatal: the z-order step below is what keeps the icons visible,
            // and it must still run if the layered style cannot be applied.
            .unwrap_or_else(|e| log::warn!("Layered style not applied ({})", e.message()));
        }
        if previous_parent != parent {
            // SetParent can return a null previous parent after a successful change.
            if let Err(err) = unsafe { SetParent(hwnd, Some(parent)) }
                && unsafe { GetAncestor(hwnd, GA_PARENT) } != parent
            {
                return Err(step("SetParent", err));
            }
        }

        let mut flags = SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED;
        if let Some(worker) = modern_worker {
            if unsafe { GetWindow(worker, GW_HWNDLAST) }.ok() != Some(worker) {
                unsafe {
                    SetWindowPos(
                        worker,
                        Some(HWND_BOTTOM),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
                    )
                }
                .map_err(|e| step("move WorkerW to bottom", e))?;
            }
        } else {
            flags |= SWP_NOZORDER;
        }
        unsafe {
            SetWindowPos(
                hwnd,
                icons,
                origin.x,
                origin.y,
                monitor.right - monitor.left,
                monitor.bottom - monitor.top,
                flags,
            )
        }
        .map_err(|e| step("place below desktop icons", e))
    })();

    if let Err(err) = placement {
        // Restore the previous styles and parent so startup can show a regular window.
        if previous_parent != parent && unsafe { GetAncestor(hwnd, GA_PARENT) } == parent {
            let old_parent = unsafe {
                IsWindow(Some(previous_parent)).as_bool() && previous_parent != GetDesktopWindow()
            };
            let _ = unsafe { SetParent(hwnd, old_parent.then_some(previous_parent)) };
        }
        let _ = set_window_style(hwnd, GWL_STYLE, previous_style);
        if needs_layered_style {
            let _ = set_window_style(hwnd, GWL_EXSTYLE, previous_ex_style);
        }
        let _ = unsafe {
            SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
            )
        };
        return Err(err);
    }
    Ok(layout)
}

/// Tags a Win32 error with the attach step that produced it, for the log.
fn step(name: &str, err: Error) -> Error {
    Error::new(err.code(), format!("{name}: {}", err.message()))
}

fn set_window_style(hwnd: HWND, index: WINDOW_LONG_PTR_INDEX, style: i32) -> Result<()> {
    unsafe {
        SetLastError(ERROR_SUCCESS);
        if SetWindowLongW(hwnd, index, style) == 0 && GetLastError() != ERROR_SUCCESS {
            return Err(Error::from_thread());
        }
    }
    Ok(())
}

fn find_legacy_worker() -> Option<HWND> {
    unsafe extern "system" fn visit(hwnd: HWND, context: LPARAM) -> BOOL {
        if unsafe { FindWindowExW(Some(hwnd), None, w!("SHELLDLL_DefView"), PCWSTR::null()) }
            .is_ok()
            && let Ok(worker) =
                unsafe { FindWindowExW(None, Some(hwnd), w!("WorkerW"), PCWSTR::null()) }
        {
            // EnumWindows calls this synchronously with a pointer to our output.
            unsafe { *(context.0 as *mut Option<HWND>) = Some(worker) };
            return false.into();
        }
        true.into()
    }

    let mut worker = None;
    let _ = unsafe {
        EnumWindows(
            Some(visit),
            LPARAM((&mut worker as *mut Option<HWND>) as isize),
        )
    };
    worker
}

pub(crate) fn window_class(hwnd: HWND) -> String {
    let mut name = [0; 256];
    let length = unsafe { GetClassNameW(hwnd, &mut name) };
    String::from_utf16_lossy(name.get(..length as usize).unwrap_or_default())
}

pub(crate) fn has_desktop_parent(hwnd: HWND) -> bool {
    let (parent, style) = unsafe {
        (
            GetAncestor(hwnd, GA_PARENT),
            GetWindowLongW(hwnd, GWL_STYLE),
        )
    };
    style as u32 & WS_CHILD.0 != 0
        && (unsafe { IsWindow(Some(parent)).as_bool() })
        && matches!(window_class(parent).as_str(), "Progman" | "WorkerW")
}

/// True when a desktop sibling that paints the static wallpaper sits above ours.
/// `above` lists the classes of the siblings above our window, nearest first.
pub fn buried(above: &[String]) -> bool {
    above.iter().any(|class| class == "WorkerW")
}

/// True when Explorer has put its WorkerW above our window inside Progman (it does so
/// when it rebuilds the desktop host, e.g. after a wallpaper or theme change), which
/// hides the wallpaper while it stays attached.
pub(crate) fn is_buried(hwnd: HWND) -> bool {
    let mut above = Vec::new();
    let mut sibling = unsafe { GetWindow(hwnd, GW_HWNDPREV) }.ok();
    while let Some(window) = sibling {
        above.push(window_class(window));
        sibling = unsafe { GetWindow(window, GW_HWNDPREV) }.ok();
    }
    buried(&above)
}

/// True when the attached wallpaper no longer covers the primary monitor exactly
/// (resolution, scaling or monitor arrangement changed). Both rects are in screen
/// pixels. An unknown (empty) monitor rect never triggers a refit.
pub fn needs_refit(window: RECT, monitor: RECT) -> bool {
    let known = monitor.right > monitor.left && monitor.bottom > monitor.top;
    known
        && (window.left, window.top, window.right, window.bottom)
            != (monitor.left, monitor.top, monitor.right, monitor.bottom)
}

pub fn primary_monitor_rect() -> RECT {
    let _dpi = DpiAwareness::per_monitor();
    primary_monitor_info().map_or_else(|_| RECT::default(), |info| info.rcMonitor)
}

pub(crate) fn primary_monitor_info() -> Result<MONITORINFO> {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let monitor = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        GetMonitorInfoW(monitor, &mut info).ok()?;
    }
    Ok(info)
}

pub(crate) struct DpiAwareness(DPI_AWARENESS_CONTEXT);

impl DpiAwareness {
    pub(crate) fn per_monitor() -> Self {
        Self(unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) })
    }
}

impl Drop for DpiAwareness {
    fn drop(&mut self) {
        // A null result signals failure. The predefined DPI-unaware context is valid.
        if !self.0.0.is_null() {
            unsafe { SetThreadDpiAwarenessContext(self.0) };
        }
    }
}

pub fn restore_wallpaper() {
    const PATH_CAPACITY: usize = (MAX_PATH * 2) as usize;
    let mut path = [0u16; PATH_CAPACITY];
    let result = unsafe {
        SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            path.len() as u32,
            Some(path.as_mut_ptr().cast()),
            Default::default(),
        )
    };
    if result.is_ok() {
        path[PATH_CAPACITY - 1] = 0;
        let _ = unsafe {
            SystemParametersInfoW(
                SPI_SETDESKWALLPAPER,
                0,
                Some(path.as_mut_ptr().cast()),
                // Repaint only: no SPIF_UPDATEINIFILE, so a Spotlight or slideshow
                // background is not rewritten into a fixed picture setting.
                Default::default(),
            )
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> RECT {
        RECT { left, top, right, bottom }
    }

    #[test]
    fn window_matching_the_monitor_needs_no_refit() {
        assert!(!needs_refit(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1080)));
    }

    #[test]
    fn resolution_change_needs_refit() {
        assert!(needs_refit(rect(0, 0, 1920, 1080), rect(0, 0, 2560, 1440)));
    }

    #[test]
    fn moved_primary_monitor_needs_refit() {
        assert!(needs_refit(rect(0, 0, 1920, 1080), rect(-1920, 0, 0, 1080)));
    }

    #[test]
    fn unknown_monitor_never_refits() {
        assert!(!needs_refit(rect(0, 0, 1920, 1080), RECT::default()));
    }

    #[test]
    fn a_workerw_above_the_wallpaper_buries_it() {
        let classes = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        assert!(buried(&classes(&["WorkerW", "SHELLDLL_DefView"])));
        assert!(!buried(&classes(&["SHELLDLL_DefView"])));
        assert!(!buried(&[]));
    }

    #[test]
    fn modern_takes_precedence() {
        assert_eq!(pick_layout(true, true), Some(Layout::Modern24H2));
        assert_eq!(pick_layout(true, false), Some(Layout::Modern24H2));
    }

    #[test]
    fn legacy_used_without_progman_child() {
        assert_eq!(pick_layout(false, true), Some(Layout::Legacy));
    }

    #[test]
    fn no_layout_without_a_workerw() {
        assert_eq!(pick_layout(false, false), None);
    }
}
