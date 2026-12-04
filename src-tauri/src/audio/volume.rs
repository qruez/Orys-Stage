//! Spotify's own volume in the Windows mixer (the per-app slider), no sign-in needed.

use super::capture::list_processes;
use std::collections::HashSet;
use windows::Win32::{
    Media::Audio::{
        IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
        eMultimedia, eRender,
    },
    System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx},
};
use windows_core::Interface;

/// Every volume handle of Spotify's audio sessions on the default speakers.
fn spotify_volumes() -> windows::core::Result<Vec<ISimpleAudioVolume>> {
    let pids: HashSet<u32> = list_processes()
        .into_iter()
        .filter(|p| p.name.eq_ignore_ascii_case("spotify.exe"))
        .map(|p| p.pid)
        .collect();
    let mut found = Vec::new();
    if pids.is_empty() {
        return Ok(found);
    }
    // SAFETY: plain COM calls on interfaces we own; COM is initialised for this thread.
    unsafe {
        // Already initialised on a thread that was used before: not an error.
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None)?;
        let sessions = manager.GetSessionEnumerator()?;
        for index in 0..sessions.GetCount()? {
            let session = sessions.GetSession(index)?;
            let Ok(control) = session.cast::<IAudioSessionControl2>() else { continue };
            if pids.contains(&control.GetProcessId().unwrap_or(0)) {
                if let Ok(volume) = session.cast::<ISimpleAudioVolume>() {
                    found.push(volume);
                }
            }
        }
    }
    Ok(found)
}

/// Spotify's volume, 0.0 to 1.0, or `None` while it is not playing anything yet.
pub fn get() -> Option<f32> {
    let volumes = spotify_volumes().ok()?;
    // SAFETY: the interface is alive for the call.
    volumes.first().and_then(|v| unsafe { v.GetMasterVolume().ok() })
}

/// Sets every Spotify session to `level` (0.0 to 1.0). Returns whether one was found.
pub fn set(level: f32) -> bool {
    let Ok(volumes) = spotify_volumes() else { return false };
    let level = level.clamp(0.0, 1.0);
    for volume in &volumes {
        // SAFETY: the interface is alive for the call; no event context is needed.
        let _ = unsafe { volume.SetMasterVolume(level, std::ptr::null()) };
    }
    !volumes.is_empty()
}

#[tauri::command(async)]
pub fn get_spotify_volume() -> Option<f32> {
    get()
}

#[tauri::command(async)]
pub fn set_spotify_volume(level: f32) -> bool {
    set(level)
}
