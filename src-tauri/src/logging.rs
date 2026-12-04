//! Minimal file logger (no extra crates). Writes to `<app log dir>/orystify.log`,
//! and to stderr in debug builds, so live checks (attach layout, pause/resume,
//! Spotify session) can be verified after the fact.

use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use log::{Level, LevelFilter, Log, Metadata, Record};

/// Logs larger than this are truncated on startup.
const MAX_BYTES: u64 = 1024 * 1024;

pub fn format_line(unix_ms: u128, level: Level, target: &str, message: &str) -> String {
    let secs = unix_ms / 1000;
    let (h, m, s) = ((secs / 3600) % 24, (secs / 60) % 60, secs % 60);
    format!("{h:02}:{m:02}:{s:02}.{:03}Z {level:<5} {target}: {message}\n", unix_ms % 1000)
}

struct FileLogger {
    file: Mutex<Option<File>>,
    last: Mutex<Option<String>>,
}

/// Collapses identical consecutive messages (e.g. a retry loop failing every 2 s)
/// so a long-running wallpaper cannot fill the log with one repeated warning.
pub fn should_write(last: &mut Option<String>, message: &str) -> bool {
    if last.as_deref() == Some(message) {
        return false;
    }
    *last = Some(message.to_owned());
    true
}

impl Log for FileLogger {
    fn enabled(&self, metadata: &Metadata) -> bool {
        metadata.level() <= Level::Info && metadata.target().starts_with("orystify")
    }

    fn log(&self, record: &Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let key = format!("{}: {}", record.level(), record.args());
        if let Ok(mut last) = self.last.lock()
            && !should_write(&mut last, &key)
        {
            return;
        }
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let line = format_line(now, record.level(), record.target(), &record.args().to_string());
        if cfg!(debug_assertions) {
            eprint!("{line}");
        }
        if let Ok(mut guard) = self.file.lock() {
            if let Some(file) = guard.as_mut() {
                let _ = file.write_all(line.as_bytes());
            }
        }
    }

    fn flush(&self) {}
}

/// Installs the logger. Safe to call once; later calls are ignored.
pub fn init(dir: &Path) {
    let _ = fs::create_dir_all(dir);
    let path = dir.join("orystify.log");
    let too_big = fs::metadata(&path).map(|m| m.len() > MAX_BYTES).unwrap_or(false);
    let file = OpenOptions::new()
        .create(true)
        .append(!too_big)
        .write(true)
        .truncate(too_big)
        .open(&path)
        .ok();
    let logger = Box::leak(Box::new(FileLogger { file: Mutex::new(file), last: Mutex::new(None) }));
    if log::set_logger(logger).is_ok() {
        log::set_max_level(LevelFilter::Info);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_time_level_target_and_message() {
        // 1970-01-01 01:02:03.045 UTC
        let ms = ((3600 + 2 * 60 + 3) * 1000 + 45) as u128;
        assert_eq!(
            format_line(ms, Level::Info, "orystify_lib::power", "pause"),
            "01:02:03.045Z INFO  orystify_lib::power: pause\n"
        );
    }

    #[test]
    fn repeated_messages_are_logged_once() {
        let mut last = None;
        assert!(should_write(&mut last, "warn: attach failed"));
        assert!(!should_write(&mut last, "warn: attach failed"));
        assert!(should_write(&mut last, "info: attached"));
        assert!(should_write(&mut last, "warn: attach failed"));
    }

    #[test]
    fn init_writes_info_lines_to_the_log_file() {
        let dir = tempfile::tempdir().unwrap();
        init(dir.path());
        log::info!(target: "orystify_lib::test", "hello log");
        let text = fs::read_to_string(dir.path().join("orystify.log")).unwrap();
        assert!(text.contains("orystify_lib::test: hello log"), "{text}");
    }
}
