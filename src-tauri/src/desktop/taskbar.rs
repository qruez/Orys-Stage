//! Full-screen look: a see-through taskbar over the wallpaper.
//!
//! Windows 11 paints the taskbar in XAML, so the old window-composition call does
//! nothing. Instead, `InitializeXamlDiagnosticsEx` loads our small TAP DLL (tap/) into
//! Explorer; it hides the taskbar's background rectangles and leaves everything else.
//! The wanted mode travels as the connection's initialization data ("clear" or
//! "restore"), so each toggle is one new connection. A watcher thread re-applies the
//! look after Explorer restarts.

use std::{
    path::{Path, PathBuf},
    sync::{
        Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use windows::{
    Win32::{
        System::LibraryLoader::{GetProcAddress, LoadLibraryW},
        UI::WindowsAndMessaging::{FindWindowW, GetWindowThreadProcessId},
    },
    core::{GUID, HRESULT, PCWSTR, w},
};

/// Must match `TAP_CLSID` in tap/src/lib.rs.
const TAP_CLSID: GUID = GUID::from_u128(0x6f2f_4d3e_8b1a_4c7e_9a55_0d1e_7c3b_aa01);
const TAP_DLL: &str = "orystify_tap.dll";

type InitializeXamlDiagnosticsEx =
    unsafe extern "system" fn(PCWSTR, u32, PCWSTR, PCWSTR, GUID, PCWSTR) -> HRESULT;

/// The mode the user wants; the watcher keeps Explorer in line with it.
static WANT_CLEAR: AtomicBool = AtomicBool::new(false);
/// Explorer process that already got the current mode.
static APPLIED: Mutex<Option<(u32, bool)>> = Mutex::new(None);
static WATCHING: AtomicBool = AtomicBool::new(false);
/// Where the TAP DLL is found (set once from the app's resource folder).
static DLL_SOURCE: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Tells the module where the bundled TAP DLL lives.
pub fn set_dll_dir(dir: &Path) {
    *DLL_SOURCE.lock().unwrap_or_else(PoisonError::into_inner) = Some(dir.join(TAP_DLL));
}

/// Clears (or restores) the taskbar background. Returns at once; the work runs on a thread.
pub fn set_clear(clear: bool) {
    WANT_CLEAR.store(clear, Ordering::SeqCst);
    let was_applied = APPLIED.lock().unwrap_or_else(PoisonError::into_inner).is_some();
    // Restoring a taskbar we never touched is a no-op.
    if !clear && !was_applied {
        return;
    }
    thread::spawn(sync);
    if clear && !WATCHING.swap(true, Ordering::SeqCst) {
        thread::Builder::new()
            .name("taskbar-watch".into())
            .spawn(|| loop {
                thread::sleep(Duration::from_secs(3));
                sync();
            })
            .ok();
    }
}

/// Brings Explorer in line with the wanted mode, once per Explorer process and mode.
fn sync() {
    static BUSY: Mutex<()> = Mutex::new(());
    let _busy = BUSY.lock().unwrap_or_else(PoisonError::into_inner);
    let clear = WANT_CLEAR.load(Ordering::SeqCst);
    let Some(pid) = explorer_pid() else { return };
    let mut applied = APPLIED.lock().unwrap_or_else(PoisonError::into_inner);
    match *applied {
        Some(state) if state == (pid, clear) => return,
        // A fresh Explorer starts opaque: nothing to restore there.
        Some((old, _)) if old != pid && !clear => {
            *applied = None;
            return;
        }
        None if !clear => return,
        _ => {}
    }
    drop(applied);
    match inject(pid, clear) {
        Ok(()) => {
            log::info!("Taskbar {} (Explorer {pid})", if clear { "cleared" } else { "restored" });
            *APPLIED.lock().unwrap_or_else(PoisonError::into_inner) = Some((pid, clear));
        }
        Err(err) => {
            log::warn!("Could not change the taskbar ({err})");
            // Do not hammer Explorer with retries every few seconds.
            *APPLIED.lock().unwrap_or_else(PoisonError::into_inner) = Some((pid, clear));
        }
    }
}

fn explorer_pid() -> Option<u32> {
    // SAFETY: plain window lookups.
    unsafe {
        let tray = FindWindowW(w!("Shell_TrayWnd"), PCWSTR::null()).ok()?;
        let mut pid = 0u32;
        GetWindowThreadProcessId(tray, Some(&mut pid));
        (pid != 0).then_some(pid)
    }
}

/// Copies the DLL to a per-version file: Explorer keeps whatever it loaded locked until
/// it exits, and the build must still be able to overwrite the original.
fn staged_dll() -> Result<PathBuf, String> {
    let source = DLL_SOURCE
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
        .or_else(dev_dll)
        .ok_or("the taskbar helper DLL is missing")?;
    let bytes = std::fs::read(&source).map_err(|err| format!("{}: {err}", source.display()))?;
    let hash = bytes.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, &b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3));
    let dir = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .ok_or("LOCALAPPDATA is not set")?
        .join(crate::app_id::IDENTIFIER)
        .join("tap");
    std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let staged = dir.join(format!("orystify_tap-{hash:016x}.dll"));
    if !staged.exists() {
        std::fs::write(&staged, &bytes).map_err(|err| err.to_string())?;
    }
    Ok(staged)
}

/// During development the DLL comes straight from the tap crate's build.
fn dev_dll() -> Option<PathBuf> {
    // The dev binary sits in src-tauri/target/<profile>/, so the crate root is three levels up.
    let exe = std::env::current_exe().ok()?;
    let path = exe.ancestors().nth(3)?.join("../tap/target/release").join(TAP_DLL);
    path.exists().then_some(path)
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

fn inject(pid: u32, clear: bool) -> Result<(), String> {
    let dll = staged_dll()?;
    // SAFETY: Windows.UI.Xaml.dll is a system library; the export has this signature.
    let init: InitializeXamlDiagnosticsEx = unsafe {
        let module = LoadLibraryW(w!("Windows.UI.Xaml.dll")).map_err(|err| err.to_string())?;
        let proc = GetProcAddress(module, windows::core::s!("InitializeXamlDiagnosticsEx"))
            .ok_or("InitializeXamlDiagnosticsEx is missing")?;
        std::mem::transmute(proc)
    };
    let dll = wide(&dll.to_string_lossy());
    let data = wide(if clear { "clear" } else { "restore" });
    // Each connection needs an endpoint name of its own; earlier ones stay taken.
    let mut last = HRESULT(0);
    for n in 1..=64 {
        let endpoint = wide(&format!("VisualDiagConnection{n}"));
        // SAFETY: all strings are NUL-terminated and outlive the call.
        let hr = unsafe {
            init(
                PCWSTR(endpoint.as_ptr()),
                pid,
                PCWSTR::null(),
                PCWSTR(dll.as_ptr()),
                TAP_CLSID,
                PCWSTR(data.as_ptr()),
            )
        };
        if hr.is_ok() {
            return Ok(());
        }
        last = hr;
    }
    Err(format!("XAML diagnostics refused the connection ({last})"))
}
