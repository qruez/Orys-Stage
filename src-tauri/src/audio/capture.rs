//! Captures only Spotify's audio (Windows process loopback) and emits `audio-frame`.

use std::{
    collections::VecDeque,
    thread,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Emitter};
use windows::Win32::{
    Foundation::CloseHandle,
    System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS},
};
use wasapi::{AudioClient, Direction, SampleType, StreamMode, WaveFormat, initialize_mta};

type WasapiResult<T> = Result<T, Box<dyn std::error::Error>>;

use super::analysis::{Analyzer, AudioFrame};

const SAMPLE_RATE: u32 = 48_000;
const CHANNELS: u16 = 2;

pub struct ProcInfo {
    pub pid: u32,
    pub parent: u32,
    pub name: String,
}

/// The root Spotify.exe: the one whose parent is not Spotify. Loopback on it with
/// "include process tree" covers the child process that actually plays audio.
pub fn pick_spotify_pid(processes: &[ProcInfo]) -> Option<u32> {
    let is_spotify = |name: &str| name.eq_ignore_ascii_case("spotify.exe");
    processes
        .iter()
        .filter(|p| is_spotify(&p.name))
        .find(|p| !processes.iter().any(|q| q.pid == p.parent && is_spotify(&q.name)))
        .map(|p| p.pid)
}

/// Interleaved float samples → mono.
pub fn mix_to_mono(interleaved: &[f32], channels: usize) -> Vec<f32> {
    let channels = channels.max(1);
    interleaved
        .chunks_exact(channels)
        .map(|frame| frame.iter().sum::<f32>() / channels as f32)
        .collect()
}

/// Merges ~47 analysis frames/s into at most one event per `interval` seconds,
/// keeping any beat that happened in between.
pub struct Throttle {
    interval: f32,
    last: f32,
    merged: Option<AudioFrame>,
}

impl Throttle {
    pub fn new(interval: f32) -> Self {
        Self { interval, last: f32::MIN, merged: None }
    }

    pub fn push(&mut self, frame: AudioFrame, now: f32) -> Option<AudioFrame> {
        let merged = match self.merged.take() {
            None => frame,
            Some(m) => AudioFrame {
                bass: m.bass.max(frame.bass),
                mid: m.mid.max(frame.mid),
                high: m.high.max(frame.high),
                energy: m.energy.max(frame.energy),
                beat: m.beat || frame.beat,
                beat_strength: m.beat_strength.max(frame.beat_strength),
            },
        };
        if now - self.last >= self.interval {
            self.last = now;
            Some(merged)
        } else {
            self.merged = Some(merged);
            None
        }
    }
}

pub fn list_processes() -> Vec<ProcInfo> {
    let mut out = Vec::new();
    let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return out;
    };
    let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    let mut ok = unsafe { Process32FirstW(snapshot, &mut entry) }.is_ok();
    while ok {
        let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
        out.push(ProcInfo {
            pid: entry.th32ProcessID,
            parent: entry.th32ParentProcessID,
            name: String::from_utf16_lossy(&entry.szExeFile[..len]),
        });
        ok = unsafe { Process32NextW(snapshot, &mut entry) }.is_ok();
    }
    let _ = unsafe { CloseHandle(snapshot) };
    out
}

/// Captures one Spotify process tree until it disappears or capture fails.
fn capture(pid: u32, mut keep_going: impl FnMut() -> bool, mut on_frame: impl FnMut(AudioFrame)) -> WasapiResult<()> {
    let format = WaveFormat::new(32, 32, SampleType::Float, SAMPLE_RATE as usize, CHANNELS as usize, None);
    let block = format.get_blockalign() as usize;
    let mut client = AudioClient::new_application_loopback_client(pid, true)?;
    let mode = StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 0 };
    client.initialize_client(&format, Direction::Capture, mode, None)?;
    let event = client.set_get_eventhandle()?;
    let capture = client.get_audiocaptureclient()?;
    client.start_stream()?;
    log::info!("Capturing Spotify audio (pid {pid})");

    let mut analyzer = Analyzer::new(SAMPLE_RATE);
    let mut throttle = Throttle::new(1.0 / 30.0);
    let started = Instant::now();
    let mut last_check = Instant::now();
    let mut bytes: VecDeque<u8> = VecDeque::new();
    let result = (|| -> WasapiResult<()> {
        while keep_going() {
            if last_check.elapsed() > Duration::from_secs(3) {
                last_check = Instant::now();
                if !list_processes().iter().any(|p| p.pid == pid) {
                    return Ok(());
                }
            }
            // Times out during silence/pauses; just loop.
            if event.wait_for_event(200).is_err() {
                continue;
            }
            capture.read_from_device_to_deque(&mut bytes)?;
            let whole = bytes.len() / block * block;
            let samples: Vec<f32> = bytes
                .drain(..whole)
                .collect::<Vec<u8>>()
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                .collect();
            for frame in analyzer.push(&mix_to_mono(&samples, CHANNELS.into())).into_iter().flatten() {
                if let Some(out) = throttle.push(frame, started.elapsed().as_secs_f32()) {
                    on_frame(out);
                }
            }
        }
        Ok(())
    })();
    let _ = client.stop_stream();
    result
}

/// Background thread: waits for Spotify, captures it, and reconnects after restarts.
pub fn start(app: AppHandle) {
    let spawned = thread::Builder::new().name("spotify-audio".into()).spawn(move || {
        let _ = initialize_mta();
        loop {
            match pick_spotify_pid(&list_processes()) {
                Some(pid) => {
                    let mut was_silent = false;
                    let emit = |out: AudioFrame| {
                        let silent = out.energy == 0.0;
                        // While the wallpaper is hidden nothing is sent; silence is sent once.
                        if crate::power::occlusion::is_paused() || (silent && was_silent) {
                            return;
                        }
                        was_silent = silent;
                        let _ = app.emit("audio-frame", out);
                    };
                    if let Err(err) = capture(pid, || true, emit) {
                        log::warn!("Spotify audio capture stopped ({err})");
                    }
                    thread::sleep(Duration::from_secs(3));
                }
                None => thread::sleep(Duration::from_secs(3)),
            }
        }
    });
    if let Err(err) = spawned {
        log::warn!("Could not start Spotify audio capture ({err})");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(pid: u32, parent: u32, name: &str) -> ProcInfo {
        ProcInfo { pid, parent, name: name.into() }
    }

    /// Live check against a running Spotify: `cargo test -- --ignored live_capture --nocapture`.
    #[test]
    #[ignore]
    fn live_capture_spotify() {
        let _ = initialize_mta();
        let pid = pick_spotify_pid(&list_processes()).expect("Spotify is not running");
        let until = Instant::now() + Duration::from_secs(4);
        let mut frames = Vec::new();
        capture(pid, || Instant::now() < until, |f| frames.push(f)).expect("capture failed");
        let beats = frames.iter().filter(|f| f.beat).count();
        let peak = frames.iter().map(|f| f.energy).fold(0.0f32, f32::max);
        println!("pid {pid}: {} frames, {beats} beats, peak energy {peak:.2}", frames.len());
        assert!(frames.len() > 60);
    }

    #[test]
    fn picks_the_root_spotify_process() {
        let list = [p(10, 4, "explorer.exe"), p(20, 10, "Spotify.exe"), p(21, 20, "Spotify.exe"), p(22, 20, "spotify.exe")];
        assert_eq!(pick_spotify_pid(&list), Some(20));
    }

    #[test]
    fn no_spotify_no_pid() {
        assert_eq!(pick_spotify_pid(&[p(10, 4, "explorer.exe")]), None);
    }

    #[test]
    fn mixes_stereo_to_mono() {
        assert_eq!(mix_to_mono(&[1.0, 0.0, 0.5, 0.5], 2), vec![0.5, 0.5]);
        assert_eq!(mix_to_mono(&[0.25, 0.75], 1), vec![0.25, 0.75]);
    }

    #[test]
    fn throttle_emits_at_most_once_per_interval_and_keeps_beats() {
        let mut t = Throttle::new(1.0 / 30.0);
        let quiet = AudioFrame { bass: 0.2, ..Default::default() };
        let hit = AudioFrame { bass: 0.9, beat: true, beat_strength: 0.8, ..Default::default() };
        assert!(t.push(quiet, 0.000).is_some());
        assert!(t.push(hit, 0.010).is_none());
        let out = t.push(quiet, 0.040).expect("interval passed");
        assert!(out.beat);
        assert_eq!(out.beat_strength, 0.8);
        assert_eq!(out.bass, 0.9);
    }
}
