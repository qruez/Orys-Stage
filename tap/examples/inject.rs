//! Dev tool: `cargo run --release --example inject -- clear|restore <dll path>`.
//! Does what Orystify's taskbar module does, without starting the app: hooks the DLL
//! onto the taskbar thread once, then posts the mode to its message window.

use std::{ffi::c_void, time::Duration};

#[link(name = "user32")]
unsafe extern "system" {
    fn FindWindowW(class: *const u16, title: *const u16) -> *mut c_void;
    fn FindWindowExW(parent: isize, after: *mut c_void, class: *const u16, title: *const u16) -> *mut c_void;
    fn GetWindowThreadProcessId(hwnd: *mut c_void, pid: *mut u32) -> u32;
    fn SetWindowsHookExW(id: i32, proc: *mut c_void, module: *mut c_void, tid: u32) -> *mut c_void;
    fn UnhookWindowsHookEx(hook: *mut c_void) -> i32;
    fn SendNotifyMessageW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> i32;
    fn SendMessageTimeoutW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize, flags: u32, timeout: u32, result: *mut usize) -> isize;
    fn PostMessageW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> i32;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn LoadLibraryW(name: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

fn tap_window() -> *mut c_void {
    unsafe { FindWindowExW(-3, std::ptr::null_mut(), wide("OrystifyTaskbarTap").as_ptr(), std::ptr::null()) }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let clear = args.get(1).map_or("clear", String::as_str) == "clear";
    let dll = args.get(2).expect("dll path");
    unsafe {
        if tap_window().is_null() {
            let class = std::env::var("TAP_CLASS").unwrap_or_else(|_| "Shell_TrayWnd".into());
            let tray = FindWindowW(wide(&class).as_ptr(), std::ptr::null());
            let mut pid = 0;
            let tid = GetWindowThreadProcessId(tray, &mut pid);
            println!("explorer pid {pid}, taskbar thread {tid}");
            let module = LoadLibraryW(wide(dll).as_ptr());
            let proc = GetProcAddress(module, c"CallWndProc".as_ptr().cast());
            let hook = SetWindowsHookExW(4, proc, module, tid);
            println!("hook {hook:?}");
            SendNotifyMessageW(tray, 0, 0, 0);
            let mut result = 0usize;
            let sent = SendMessageTimeoutW(tray, 0, 0, 0, 0x2, 3000, &mut result);
            println!("sent {sent}, last error {:?}", std::io::Error::last_os_error());
            for _ in 0..60 {
                if !tap_window().is_null() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(500));
            }
            UnhookWindowsHookEx(hook);
        }
        let window = tap_window();
        println!("tap window {window:?}");
        if !window.is_null() {
            PostMessageW(window, 0x8000 + 1, usize::from(clear), 0);
        }
    }
}
