//! Orystify's taskbar TAP (a XAML Diagnostics "tool attach package").
//!
//! Orystify loads this DLL onto Explorer's taskbar thread with a `WH_CALLWNDPROC` hook.
//! Inside Explorer, `DllMain` starts a thread that calls `InitializeXamlDiagnosticsEx` for
//! Explorer's own process (it does nothing when called from another process), which pins
//! the DLL and hands our COM object the diagnostics site. We then watch the taskbar's
//! XAML tree and set `Opacity` to 0 on the two rectangles that paint its background
//! (`BackgroundFill` and `BackgroundStroke` under `Taskbar.TaskbarBackground`).
//! Icons, the Start button and the tray keep working: only the paint goes.
//!
//! XAML diagnostics attaches only once per Explorer process, so toggles go through a
//! message-only window (class `OrystifyTaskbarTap`) created on the taskbar's UI thread
//! by the first tree callback. Orystify posts `WM_APP + 1` with wParam 1 (clear) or
//! 0 (restore) to it, so every change runs on the UI thread.
//!
//! Rules inside Explorer: no panics escape (every entry point catches them), nothing
//! blocks the UI thread, and anything unexpected is ignored rather than retried.

#![allow(non_snake_case)]

use std::{
    collections::HashMap,
    ffi::c_void,
    panic::{AssertUnwindSafe, catch_unwind},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use windows_core::{BSTR, GUID, HRESULT, IUnknown, Interface, implement, interface};

/// XAML's diagnostics objects are free-threaded; the bindings just do not say so.
struct Agile<T>(T);
// SAFETY: the XAML diagnostics interfaces we hold are agile (callable from any thread).
unsafe impl<T> Send for Agile<T> {}
// SAFETY: as above.
unsafe impl<T> Sync for Agile<T> {}

const S_OK: HRESULT = HRESULT(0);
const S_FALSE: HRESULT = HRESULT(1);
const E_FAIL: HRESULT = HRESULT(0x8000_4005_u32 as i32);
const E_NOINTERFACE: HRESULT = HRESULT(0x8000_4002_u32 as i32);
const E_POINTER: HRESULT = HRESULT(0x8000_4003_u32 as i32);
const CLASS_E_CLASSNOTAVAILABLE: HRESULT = HRESULT(0x8004_0111_u32 as i32);
const CLASS_E_NOAGGREGATION: HRESULT = HRESULT(0x8004_0110_u32 as i32);

/// Must match `TAP_CLSID` in src-tauri/src/desktop/taskbar.rs.
pub const TAP_CLSID: GUID = GUID::from_u128(0x6f2f_4d3e_8b1a_4c7e_9a55_0d1e_7c3b_aa01);

type InstanceHandle = u64;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ParentChildRelation {
    parent: InstanceHandle,
    child: InstanceHandle,
    child_index: u32,
}

#[repr(C)]
pub struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
pub struct SourceInfo {
    file_name: *const u16,
    line_number: u32,
    column_number: u32,
    char_position: u32,
    hash: *const u16,
}

#[repr(C)]
pub struct VisualElement {
    handle: InstanceHandle,
    src_info: SourceInfo,
    type_name: *const u16,
    name: *const u16,
    num_children: u32,
}

#[repr(C)]
pub struct PropertyChainSource {
    handle: InstanceHandle,
    target_type: *const u16,
    name: *const u16,
    source: i32,
    src_info: SourceInfo,
}

#[repr(C)]
pub struct PropertyChainValue {
    index: u32,
    type_name: *const u16,
    declaring_type: *const u16,
    value_type: *const u16,
    item_type: *const u16,
    value: *const u16,
    overridden: i32,
    metadata_bits: i64,
    property_name: *const u16,
    property_chain_index: u32,
}

const MUTATION_ADD: i32 = 0;
const MUTATION_REMOVE: i32 = 1;

// ---- COM interfaces from xamlom.h / ocidl.h, declared by hand ----

#[interface("FC4801A3-2BA9-11CF-A229-00AA003D7352")]
unsafe trait IObjectWithSite: IUnknown {
    fn SetSite(&self, site: *mut c_void) -> HRESULT;
    fn GetSite(&self, riid: *const GUID, out: *mut *mut c_void) -> HRESULT;
}

#[interface("00000001-0000-0000-C000-000000000046")]
unsafe trait IClassFactory: IUnknown {
    fn CreateInstance(&self, outer: *mut c_void, riid: *const GUID, out: *mut *mut c_void) -> HRESULT;
    fn LockServer(&self, lock: i32) -> HRESULT;
}

#[interface("18C9E2B6-3F43-4116-9F2B-FF935D7770D2")]
unsafe trait IXamlDiagnostics: IUnknown {
    fn GetDispatcher(&self, out: *mut *mut c_void) -> HRESULT;
    fn GetUiLayer(&self, out: *mut *mut c_void) -> HRESULT;
    fn GetApplication(&self, out: *mut *mut c_void) -> HRESULT;
    fn GetIInspectableFromHandle(&self, handle: InstanceHandle, out: *mut *mut c_void) -> HRESULT;
    fn GetHandleFromIInspectable(&self, inspectable: *mut c_void, out: *mut InstanceHandle) -> HRESULT;
    fn HitTest(&self, rect: Rect, count: *mut u32, out: *mut *mut InstanceHandle) -> HRESULT;
    fn RegisterInstance(&self, inspectable: *mut c_void, out: *mut InstanceHandle) -> HRESULT;
    fn GetInitializationData(&self, out: *mut *mut u16) -> HRESULT;
}

#[interface("A593B11A-D17F-48BB-8F66-83910731C8A5")]
unsafe trait IVisualTreeService: IUnknown {
    fn AdviseVisualTreeChange(&self, callback: *mut c_void) -> HRESULT;
    fn UnadviseVisualTreeChange(&self, callback: *mut c_void) -> HRESULT;
    fn GetEnums(&self, count: *mut u32, enums: *mut *mut c_void) -> HRESULT;
    fn CreateInstance(&self, type_name: *const u16, value: *const u16, out: *mut InstanceHandle) -> HRESULT;
    fn GetPropertyValuesChain(
        &self,
        instance: InstanceHandle,
        source_count: *mut u32,
        sources: *mut *mut PropertyChainSource,
        property_count: *mut u32,
        values: *mut *mut PropertyChainValue,
    ) -> HRESULT;
    fn SetProperty(&self, instance: InstanceHandle, value: InstanceHandle, property_index: u32) -> HRESULT;
    fn ClearProperty(&self, instance: InstanceHandle, property_index: u32) -> HRESULT;
}

#[interface("AA7A8931-80E4-4FEC-8F3B-553F87B4966E")]
unsafe trait IVisualTreeServiceCallback: IUnknown {
    fn OnVisualTreeChange(&self, relation: ParentChildRelation, element: VisualElement, mutation: i32) -> HRESULT;
}

#[interface("BAD9EB88-AE77-4397-B948-5FA2DB0A19EA")]
unsafe trait IVisualTreeServiceCallback2: IVisualTreeServiceCallback {
    fn OnElementStateChanged(&self, element: InstanceHandle, state: i32, context: *const u16) -> HRESULT;
}

// ---- Shared state (one DLL instance per Explorer, many connections) ----

/// True: background hidden. Set by the newest connection's initialization data.
static CLEAR: AtomicBool = AtomicBool::new(false);

#[derive(Default)]
struct Tree {
    /// Type name of every element we have seen, to check a rectangle's parent.
    types: HashMap<InstanceHandle, String>,
    /// The background rectangles found so far.
    targets: Vec<InstanceHandle>,
    /// `Opacity` property index (the same for every Rectangle), once looked up.
    opacity_index: Option<u32>,
}

static TREE: Mutex<Option<Tree>> = Mutex::new(None);
/// The diagnostics service, kept for toggles that arrive through the message window.
static SERVICE: Mutex<Option<Agile<IVisualTreeService>>> = Mutex::new(None);

const WM_SET_MODE: u32 = 0x8000 + 1;
const HWND_MESSAGE: isize = -3;

#[repr(C)]
struct WndClassW {
    style: u32,
    wnd_proc: unsafe extern "system" fn(*mut c_void, u32, usize, isize) -> isize,
    cls_extra: i32,
    wnd_extra: i32,
    instance: *mut c_void,
    icon: *mut c_void,
    cursor: *mut c_void,
    background: *mut c_void,
    menu_name: *const u16,
    class_name: *const u16,
}

#[link(name = "user32")]
unsafe extern "system" {
    fn RegisterClassW(class: *const WndClassW) -> u16;
    fn CreateWindowExW(
        ex_style: u32, class: *const u16, title: *const u16, style: u32,
        x: i32, y: i32, w: i32, h: i32, parent: isize, menu: *mut c_void, instance: *mut c_void, param: *mut c_void,
    ) -> *mut c_void;
    fn DefWindowProcW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> isize;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetModuleHandleW(name: *const u16) -> *mut c_void;
    fn GetModuleFileNameW(module: *mut c_void, buffer: *mut u16, size: u32) -> u32;
    fn GetCurrentProcessId() -> u32;
    fn LoadLibraryExW(name: *const u16, file: *mut c_void, flags: u32) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
}

#[link(name = "user32")]
unsafe extern "system" {
    fn CallNextHookEx(hook: *mut c_void, code: i32, wparam: usize, lparam: isize) -> isize;
}

/// This DLL's module handle, from `DllMain`.
static MODULE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn module_path(module: *mut c_void) -> Vec<u16> {
    let mut buffer = vec![0u16; 1024];
    // SAFETY: the buffer is as long as we say.
    let len = unsafe { GetModuleFileNameW(module, buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    buffer.truncate(len);
    buffer
}

fn in_explorer() -> bool {
    let exe = String::from_utf16_lossy(&module_path(std::ptr::null_mut())).to_lowercase();
    exe.ends_with(r"\explorer.exe")
}

type InitializeXamlDiagnosticsEx =
    unsafe extern "system" fn(*const u16, u32, *const u16, *const u16, GUID, *const u16) -> HRESULT;

/// Runs inside Explorer: asks XAML to attach our TAP to Explorer itself.
fn install() {
    log("install: start");
    let mut path = module_path(MODULE.load(Ordering::SeqCst) as *mut c_void);
    path.push(0);
    // SAFETY: a system DLL and its documented export.
    let init: InitializeXamlDiagnosticsEx = unsafe {
        // LOAD_LIBRARY_SEARCH_SYSTEM32
        let xaml = LoadLibraryExW(wide("Windows.UI.Xaml.dll").as_ptr(), std::ptr::null_mut(), 0x800);
        let proc = GetProcAddress(xaml, c"InitializeXamlDiagnosticsEx".as_ptr().cast());
        if proc.is_null() {
            log("InitializeXamlDiagnosticsEx missing");
            return;
        }
        std::mem::transmute(proc)
    };
    let pid = unsafe { GetCurrentProcessId() };
    // One attempt per thread: XAML ignores a second call from the same thread.
    for attempt in 1..=60 {
        let endpoint = wide(&format!("VisualDiagConnection{attempt}"));
        let path = path.clone();
        let hr = std::thread::spawn(move || unsafe {
            init(endpoint.as_ptr(), pid, std::ptr::null(), path.as_ptr(), TAP_CLSID, std::ptr::null())
        })
        .join()
        .unwrap_or(E_FAIL);
        log(&format!("attach attempt {attempt}: {hr}"));
        if hr.is_ok() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
}

/// Loader entry point: in Explorer, start attaching (off the loader lock).
///
/// # Safety
/// Called by the Windows loader.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn DllMain(module: *mut c_void, reason: u32, _reserved: *mut c_void) -> i32 {
    const DLL_PROCESS_ATTACH: u32 = 1;
    static STARTED: AtomicBool = AtomicBool::new(false);
    if reason == DLL_PROCESS_ATTACH {
        MODULE.store(module as usize, Ordering::SeqCst);
        let exe = String::from_utf16_lossy(&module_path(std::ptr::null_mut()));
        log(&format!("loaded into {exe}"));
        if in_explorer() && !STARTED.swap(true, Ordering::SeqCst) {
            std::thread::spawn(|| {
                let _ = catch_unwind(install);
            });
        }
    }
    1
}

/// The hook Orystify installs to get this DLL onto the taskbar thread. It does nothing.
///
/// # Safety
/// Called by Windows as a `WH_CALLWNDPROC` hook.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn CallWndProc(code: i32, wparam: usize, lparam: isize) -> isize {
    unsafe { CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam) }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

/// Applies the current mode to every known background rectangle (UI thread only).
fn apply_all() {
    let Ok(service) = SERVICE.lock() else { return };
    let Some(service) = service.as_ref() else { return };
    let Ok(mut lock) = TREE.lock() else { return };
    let tree = lock.get_or_insert_with(Tree::default);
    for handle in tree.targets.clone() {
        apply(&service.0, tree, handle);
    }
}

unsafe extern "system" fn tap_wnd_proc(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> isize {
    if msg == WM_SET_MODE {
        let _ = catch_unwind(|| {
            CLEAR.store(wparam == 1, Ordering::SeqCst);
            log(&format!("mode message, clear = {}", wparam == 1));
            apply_all();
        });
        return 0;
    }
    // SAFETY: default handling for every other message.
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

/// Creates the message window on the calling (UI) thread, once.
fn create_message_window() {
    static CREATED: AtomicBool = AtomicBool::new(false);
    if CREATED.swap(true, Ordering::SeqCst) {
        return;
    }
    let class = wide("OrystifyTaskbarTap");
    // SAFETY: plain Win32 window creation with a static window procedure.
    unsafe {
        let instance = GetModuleHandleW(std::ptr::null());
        let wc = WndClassW {
            style: 0,
            wnd_proc: tap_wnd_proc,
            cls_extra: 0,
            wnd_extra: 0,
            instance,
            icon: std::ptr::null_mut(),
            cursor: std::ptr::null_mut(),
            background: std::ptr::null_mut(),
            menu_name: std::ptr::null(),
            class_name: class.as_ptr(),
        };
        RegisterClassW(&wc);
        let hwnd = CreateWindowExW(
            0, class.as_ptr(), class.as_ptr(), 0, 0, 0, 0, 0,
            HWND_MESSAGE, std::ptr::null_mut(), instance, std::ptr::null_mut(),
        );
        log(&format!("message window {hwnd:?}"));
    }
}

const TARGET_PARENT: &str = "Taskbar.TaskbarBackground";
const TARGET_NAMES: [&str; 2] = ["BackgroundFill", "BackgroundStroke"];

fn wide_to_string(ptr: *const u16) -> String {
    if ptr.is_null() {
        return String::new();
    }
    let mut len = 0;
    // SAFETY: XAML hands us NUL-terminated strings that live for the call.
    unsafe {
        while *ptr.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len))
    }
}

/// Appends a line to Orystify's log folder (diagnostics only; failures are ignored).
fn log(line: &str) {
    use std::io::Write;
    let Some(dir) = std::env::var_os("LOCALAPPDATA") else { return };
    let path = std::path::PathBuf::from(dir).join("app.orys.stage").join("logs").join("tap.log");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{line}");
    }
}

fn guard(f: impl FnOnce() -> HRESULT) -> HRESULT {
    catch_unwind(AssertUnwindSafe(f)).unwrap_or(E_FAIL)
}

/// Looks up the `Opacity` property index on a rectangle.
fn find_opacity(service: &IVisualTreeService, handle: InstanceHandle) -> Option<u32> {
    let mut source_count = 0u32;
    let mut sources: *mut PropertyChainSource = std::ptr::null_mut();
    let mut count = 0u32;
    let mut values: *mut PropertyChainValue = std::ptr::null_mut();
    // SAFETY: out-pointers are valid; the arrays are read only while alive (leaked: a
    // one-time lookup of a few kilobytes inside Explorer, never repeated).
    unsafe {
        service.GetPropertyValuesChain(handle, &mut source_count, &mut sources, &mut count, &mut values).ok().ok()?;
        if values.is_null() {
            return None;
        }
        std::slice::from_raw_parts(values, count as usize)
            .iter()
            .find(|value| wide_to_string(value.property_name) == "Opacity")
            .map(|value| value.index)
    }
}

/// Hides (or shows again) one background rectangle. Runs on Explorer's UI thread.
fn apply(service: &IVisualTreeService, tree: &mut Tree, handle: InstanceHandle) {
    if tree.opacity_index.is_none() {
        tree.opacity_index = find_opacity(service, handle);
    }
    let Some(index) = tree.opacity_index else {
        log("Opacity property not found");
        return;
    };
    // SAFETY: plain COM calls with owned BSTRs that outlive them.
    unsafe {
        if CLEAR.load(Ordering::SeqCst) {
            let type_name = BSTR::from("Windows.Foundation.Double");
            let zero = BSTR::from("0");
            let mut value: InstanceHandle = 0;
            let created = service.CreateInstance(type_name.as_ptr(), zero.as_ptr(), &mut value);
            let set = if created.is_ok() { service.SetProperty(handle, value, index) } else { created };
            log(&format!("clear {handle:#x} opacity#{index}: create {created} set {set}"));
        } else {
            let cleared = service.ClearProperty(handle, index);
            log(&format!("restore {handle:#x}: {cleared}"));
        }
    }
}

// ---- The tree watcher ----

#[implement(IVisualTreeServiceCallback2, IVisualTreeServiceCallback)]
struct Watcher {
    service: Agile<IVisualTreeService>,
}

impl IVisualTreeServiceCallback_Impl for Watcher_Impl {
    unsafe fn OnVisualTreeChange(&self, relation: ParentChildRelation, element: VisualElement, mutation: i32) -> HRESULT {
        guard(|| {
            // Tree callbacks arrive on the taskbar's UI thread: the window lives there.
            create_message_window();
            let Ok(mut lock) = TREE.lock() else { return S_OK };
            let tree = lock.get_or_insert_with(Tree::default);
            match mutation {
                MUTATION_ADD => {
                    let type_name = wide_to_string(element.type_name);
                    let name = wide_to_string(element.name);
                    let is_target = TARGET_NAMES.contains(&name.as_str())
                        && tree.types.get(&relation.parent).is_some_and(|parent| parent == TARGET_PARENT);
                    if name.contains("Background") || type_name.starts_with("Taskbar.") {
                        let parent = tree.types.get(&relation.parent).cloned().unwrap_or_default();
                        log(&format!("seen {type_name} \"{name}\" under {parent}"));
                    }
                    tree.types.insert(element.handle, type_name);
                    if is_target {
                        if !tree.targets.contains(&element.handle) {
                            tree.targets.push(element.handle);
                        }
                        apply(&self.service.0, tree, element.handle);
                    }
                }
                MUTATION_REMOVE => {
                    tree.types.remove(&element.handle);
                    tree.targets.retain(|&handle| handle != element.handle);
                }
                _ => {}
            }
            S_OK
        })
    }
}

impl IVisualTreeServiceCallback2_Impl for Watcher_Impl {
    unsafe fn OnElementStateChanged(&self, _element: InstanceHandle, _state: i32, _context: *const u16) -> HRESULT {
        S_OK
    }
}

// ---- The TAP object Explorer creates ----

#[implement(IObjectWithSite)]
struct Tap {
    site: Mutex<Option<Agile<IUnknown>>>,
}

impl IObjectWithSite_Impl for Tap_Impl {
    unsafe fn SetSite(&self, site: *mut c_void) -> HRESULT {
        guard(|| {
            // SAFETY: a null or valid IUnknown from XAML; borrowed, so clone to keep it.
            let Some(site) = (unsafe { IUnknown::from_raw_borrowed(&site) }).cloned() else {
                if let Ok(mut slot) = self.site.lock() {
                    *slot = None;
                }
                return S_OK;
            };
            log("site set");
            let Ok(service) = site.cast::<IVisualTreeService>() else { return E_NOINTERFACE };
            if let Ok(mut slot) = self.site.lock() {
                *slot = Some(Agile(site));
            }
            if let Ok(mut slot) = SERVICE.lock() {
                *slot = Some(Agile(service.clone()));
            }
            // Advising from this thread hangs XAML; a short-lived thread does it.
            let watcher: IVisualTreeServiceCallback2 = Watcher { service: Agile(service.clone()) }.into();
            let raw_service = service.into_raw() as usize;
            let raw_watcher = watcher.into_raw() as usize;
            std::thread::spawn(move || {
                let _ = catch_unwind(|| {
                    // SAFETY: we own both references (into_raw above) and release them here.
                    unsafe {
                        let service = IVisualTreeService::from_raw(raw_service as *mut c_void);
                        let watcher = IVisualTreeServiceCallback2::from_raw(raw_watcher as *mut c_void);
                        let advised = service.AdviseVisualTreeChange(watcher.as_raw());
                        log(&format!("advise: {advised}"));
                    }
                });
            });
            S_OK
        })
    }

    unsafe fn GetSite(&self, riid: *const GUID, out: *mut *mut c_void) -> HRESULT {
        guard(|| {
            if out.is_null() {
                return E_POINTER;
            }
            // SAFETY: out is a valid out-pointer from the caller.
            unsafe { *out = std::ptr::null_mut() };
            let Ok(slot) = self.site.lock() else { return E_FAIL };
            match slot.as_ref() {
                // SAFETY: standard QueryInterface forwarding.
                Some(site) => unsafe { site.0.query(riid, out) },
                None => E_FAIL,
            }
        })
    }
}

#[implement(IClassFactory)]
struct Factory;

impl IClassFactory_Impl for Factory_Impl {
    unsafe fn CreateInstance(&self, outer: *mut c_void, riid: *const GUID, out: *mut *mut c_void) -> HRESULT {
        guard(|| {
            if out.is_null() {
                return E_POINTER;
            }
            // SAFETY: out is a valid out-pointer from the caller.
            unsafe { *out = std::ptr::null_mut() };
            if !outer.is_null() {
                return CLASS_E_NOAGGREGATION;
            }
            let tap: IUnknown = Tap { site: Mutex::new(None) }.into();
            // SAFETY: standard QueryInterface.
            unsafe { tap.query(riid, out) }
        })
    }

    unsafe fn LockServer(&self, _lock: i32) -> HRESULT {
        S_OK
    }
}

/// COM entry point: Explorer asks for our class factory.
///
/// # Safety
/// Called by COM with valid pointers.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn DllGetClassObject(clsid: *const GUID, riid: *const GUID, out: *mut *mut c_void) -> HRESULT {
    guard(|| {
        if out.is_null() || clsid.is_null() {
            return E_POINTER;
        }
        // SAFETY: valid pointers from COM.
        unsafe {
            *out = std::ptr::null_mut();
            if *clsid != TAP_CLSID {
                return CLASS_E_CLASSNOTAVAILABLE;
            }
            let factory: IClassFactory = Factory.into();
            factory.query(riid, out)
        }
    })
}

/// Stays loaded: XAML keeps raw pointers into us for the life of Explorer.
#[unsafe(no_mangle)]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    S_FALSE
}
