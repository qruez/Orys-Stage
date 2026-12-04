//! Play, pause, skip and seek Spotify through Windows' media session (no sign-in needed).

use super::smtc::is_spotify_app_id;
use windows::{
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as SessionManager,
    },
    Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize},
};

fn spotify_session() -> Result<Session, String> {
    // SAFETY: initialising WinRT on this worker thread; an earlier init is fine.
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
    let manager = SessionManager::RequestAsync()
        .and_then(|request| request.join())
        .map_err(|err| err.to_string())?;
    let sessions = manager.GetSessions().map_err(|err| err.to_string())?;
    for index in 0..sessions.Size().map_err(|err| err.to_string())? {
        let session = sessions.GetAt(index).map_err(|err| err.to_string())?;
        if session.SourceAppUserModelId().is_ok_and(|id| is_spotify_app_id(&id.to_string_lossy())) {
            return Ok(session);
        }
    }
    Err("spotify-not-running".into())
}

fn done(result: windows::core::Result<bool>) -> Result<(), String> {
    match result {
        Ok(true) => Ok(()),
        Ok(false) => Err("spotify-refused".into()),
        Err(err) => Err(err.to_string()),
    }
}

#[tauri::command(async)]
pub fn media_toggle() -> Result<(), String> {
    done(spotify_session()?.TryTogglePlayPauseAsync().and_then(|op| op.join()))
}

#[tauri::command(async)]
pub fn media_next() -> Result<(), String> {
    done(spotify_session()?.TrySkipNextAsync().and_then(|op| op.join()))
}

#[tauri::command(async)]
pub fn media_previous() -> Result<(), String> {
    done(spotify_session()?.TrySkipPreviousAsync().and_then(|op| op.join()))
}

/// Jumps to `position_ms` in the current track.
#[tauri::command(async)]
pub fn media_seek(position_ms: u64) -> Result<(), String> {
    // SMTC counts in 100 ns ticks.
    let ticks = i64::try_from(position_ms.saturating_mul(10_000)).unwrap_or(i64::MAX);
    done(spotify_session()?.TryChangePlaybackPositionAsync(ticks).and_then(|op| op.join()))
}
