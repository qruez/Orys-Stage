use crate::{
    config::write_atomically,
    lyrics::{
        LyricLine,
        lrclib::{LyricsCache, LyricsResult, TrackQuery, cache_key, fetch_lyrics, try_http_client},
    },
};
use anyhow::{Context, Result, ensure};
use reqwest::Client;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use windows::{
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as SessionManager,
        GlobalSystemMediaTransportControlsSessionMediaProperties as MediaProperties,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus,
    },
    Storage::Streams::DataReader,
    Win32::{
        Foundation::E_POINTER,
        System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize},
    },
};

const POLL_INTERVAL: Duration = Duration::from_secs(1);
/// Polls spent waiting for a cover that arrives after its track.
const COVER_RETRIES: u32 = 30;
const TICKS_PER_MS: i64 = 10_000;

pub fn is_spotify_app_id(id: &str) -> bool {
    const STORE_PREFIX: &str = "SpotifyAB.SpotifyMusic";

    id.eq_ignore_ascii_case("Spotify.exe")
        || id
            .get(..STORE_PREFIX.len())
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(STORE_PREFIX))
}

pub fn filetime_to_unix_ms(universal_time_100ns: i64) -> u64 {
    const UNIX_EPOCH_FILETIME: i64 = 116_444_736_000_000_000;

    ticks_to_ms(universal_time_100ns.saturating_sub(UNIX_EPOCH_FILETIME))
}

fn ticks_to_ms(ticks: i64) -> u64 {
    (ticks.max(0) / TICKS_PER_MS) as u64
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackChanged {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    pub cover_path: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverChangedEvt {
    pub cover_path: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackStateEvt {
    pub playing: bool,
    pub position_ms: u64,
    pub updated_at_ms: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsEvt {
    pub track_key: String,
    pub lines: Option<Vec<LyricLine>>,
}

#[derive(PartialEq, Eq)]
struct ReportedPlayback {
    playing: bool,
    position_ticks: i64,
    updated_at_ticks: i64,
}

#[derive(Default)]
struct MediaSnapshot {
    track: Option<Arc<TrackChanged>>,
    playback: Option<(ReportedPlayback, PlaybackStateEvt)>,
    lyrics: Option<LyricsEvt>,
    /// A cover that Spotify published after the track itself.
    late_cover: Option<String>,
}

impl MediaSnapshot {
    fn accept_late_cover(&mut self, expected: &Arc<TrackChanged>, path: String) -> Option<CoverChangedEvt> {
        let current = self.track.as_ref()?;
        if !Arc::ptr_eq(current, expected) || self.late_cover.is_some() {
            return None;
        }
        let event = CoverChangedEvt { cover_path: path.clone() };
        self.late_cover = Some(path);
        Some(event)
    }
}

#[derive(Clone)]
struct MediaState {
    snapshot: Arc<Mutex<Option<MediaSnapshot>>>,
    current_track_key: Arc<Mutex<String>>,
}

impl MediaState {
    fn new() -> Self {
        Self {
            // An empty snapshot lets the first poll publish idle if Spotify is absent.
            snapshot: Arc::new(Mutex::new(Some(MediaSnapshot::default()))),
            current_track_key: Arc::default(),
        }
    }

    fn read_late_cover(&self, read: impl FnOnce() -> Option<String>) -> Option<(Arc<TrackChanged>, String)> {
        let track = {
            let events = lock(&self.snapshot);
            let snapshot = events.as_ref()?;
            let track = snapshot.track.as_ref()?;
            if track.cover_path.is_some() || snapshot.late_cover.is_some() {
                return None;
            }
            Arc::clone(track)
        };
        read().map(|path| (track, path))
    }
}

pub fn start(app: AppHandle) {
    let state = MediaState::new();
    if !app.manage(state.clone()) {
        return;
    }

    let watcher = Watcher {
        app,
        state,
        client: None,
        cover_retries: 0,
    };
    if let Err(err) = thread::Builder::new()
        .name("spotify-smtc".into())
        .spawn(move || watcher.run())
    {
        log::warn!("Could not start the Spotify SMTC thread: {err}");
    }
}

/// The bytes of a cached cover. The webview reads them over IPC instead of the asset protocol,
/// whose scope check refuses these files.
#[tauri::command]
pub fn read_cover(app: AppHandle, path: String) -> Result<tauri::ipc::Response, String> {
    let dir = app.path().app_cache_dir().map_err(|err| err.to_string())?.join("covers");
    let dir = dir.canonicalize().map_err(|err| err.to_string())?;
    let file = std::path::Path::new(&path).canonicalize().map_err(|err| err.to_string())?;
    if !file.starts_with(&dir) {
        return Err(format!("not a cached cover: {} vs {}", file.display(), dir.display()));
    }
    std::fs::read(&file).map(tauri::ipc::Response::new).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn request_media_snapshot(app: AppHandle) {
    let Some(state) = app.try_state::<MediaState>() else {
        return;
    };
    let snapshot = lock(&state.snapshot);
    let Some(snapshot) = snapshot.as_ref() else {
        emit(&app, "idle", ());
        return;
    };
    if let Some(track) = &snapshot.track {
        emit(&app, "track-changed", track.as_ref());
    }
    if let Some((_, playback)) = &snapshot.playback {
        emit(&app, "playback-state", playback);
    }
    if let Some(lyrics) = &snapshot.lyrics {
        emit(&app, "lyrics", lyrics);
    }
    if let Some(path) = &snapshot.late_cover {
        emit(&app, "cover-changed", CoverChangedEvt { cover_path: path.clone() });
    }
}

struct WinRtApartment;

impl WinRtApartment {
    fn initialize() -> windows::core::Result<Self> {
        // The watcher owns this thread and drops the guard on the same thread.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}

impl Drop for WinRtApartment {
    fn drop(&mut self) {
        // Each successful RoInitialize call is balanced by RoUninitialize.
        unsafe { RoUninitialize() };
    }
}

struct Watcher {
    app: AppHandle,
    state: MediaState,
    client: Option<Client>,
    cover_retries: u32,
}

impl Watcher {
    fn run(mut self) {
        let _apartment = loop {
            match WinRtApartment::initialize() {
                Ok(apartment) => break apartment,
                Err(err) => log::warn!("Could not initialize WinRT for Spotify SMTC: {err}"),
            }
            thread::sleep(POLL_INTERVAL);
        };

        let mut manager = None;
        loop {
            if let Err(err) = self.poll(&mut manager) {
                log::warn!("Spotify SMTC poll failed: {err:#}");
            }
            thread::sleep(POLL_INTERVAL);
        }
    }

    fn poll(&mut self, manager: &mut Option<SessionManager>) -> Result<()> {
        let active_manager = match manager {
            Some(manager) => manager,
            None => manager.insert(
                SessionManager::RequestAsync()
                    .and_then(|request| request.join())
                    .context("requesting the SMTC session manager")?,
            ),
        };
        let sessions = match active_manager.GetSessions() {
            Ok(sessions) => sessions,
            Err(err) => {
                *manager = None;
                return Err(err).context("enumerating SMTC sessions");
            }
        };
        for index in 0..sessions.Size()? {
            let session = sessions.GetAt(index)?;
            match session.SourceAppUserModelId() {
                Ok(id) if is_spotify_app_id(&id.to_string_lossy()) => {
                    return self.poll_session(&session);
                }
                Ok(_) => {}
                Err(err) => log::warn!("Could not read the SMTC source app ID: {err}"),
            }
        }

        let mut snapshot = lock(&self.state.snapshot);
        if snapshot.take().is_some() {
            lock(&self.state.current_track_key).clear();
            emit(&self.app, "idle", ());
        }
        Ok(())
    }

    fn poll_session(&mut self, session: &Session) -> Result<()> {
        let properties = session
            .TryGetMediaPropertiesAsync()?
            .join()
            .context("reading Spotify metadata")?;
        let timeline = session.GetTimelineProperties()?;
        let playback = ReportedPlayback {
            playing: session.GetPlaybackInfo()?.PlaybackStatus()? == PlaybackStatus::Playing,
            position_ticks: timeline.Position()?.duration,
            updated_at_ticks: timeline.LastUpdatedTime()?.universal_time,
        };
        let observed_at = SystemTime::now();
        let query = TrackQuery {
            title: properties.Title()?.to_string_lossy(),
            artist: properties.Artist()?.to_string_lossy(),
            album: properties.AlbumTitle()?.to_string_lossy(),
            duration_ms: ticks_to_ms(timeline.EndTime()?.duration),
        };
        let track_changed = is_new_track(
            lock(&self.state.snapshot)
                .as_ref()
                .and_then(|snapshot| snapshot.track.as_deref()),
            &query,
        );

        let new_track = track_changed.then(|| {
            let cache_dir = match self.app.path().app_cache_dir() {
                Ok(dir) => Some(dir),
                Err(err) => {
                    log::warn!("Could not resolve the media cache directory: {err}");
                    None
                }
            };
            let cover_path = cache_dir.as_ref().and_then(|dir| {
                cache_cover(&properties, dir).unwrap_or_else(|err| {
                    log::warn!("Could not cache the Spotify cover: {err:#}");
                    None
                })
            });
            let track = Arc::new(TrackChanged {
                title: query.title.clone(),
                artist: query.artist.clone(),
                album: query.album.clone(),
                duration_ms: query.duration_ms,
                cover_path,
            });
            (track, cache_key(&query), cache_dir)
        });
        // Spotify can publish the picture after the title. Keep WinRT and disk I/O outside the lock.
        let late_cover = if !track_changed && self.cover_retries < COVER_RETRIES {
            self.state.read_late_cover(|| {
                self.cover_retries += 1;
                let dir = self.app.path().app_cache_dir().ok()?;
                cache_cover(&properties, &dir).ok().flatten()
            })
        } else {
            None
        };

        // Publish and replay events under the snapshot lock to keep their order across threads.
        let mut events = lock(&self.state.snapshot);
        let snapshot = events.get_or_insert_with(MediaSnapshot::default);
        if let Some((track, key, _)) = &new_track {
            lock(&self.state.current_track_key).clone_from(key);
            snapshot.track = Some(Arc::clone(track));
            snapshot.lyrics = None;
            snapshot.late_cover = None;
            self.cover_retries = if track.cover_path.is_some() { COVER_RETRIES } else { 0 };
            emit(&self.app, "track-changed", track.as_ref());
        } else if let Some((track, path)) = late_cover
            && let Some(event) = snapshot.accept_late_cover(&track, path)
        {
            self.cover_retries = COVER_RETRIES;
            emit(&self.app, "cover-changed", event);
        }
        if track_changed
            || snapshot
                .playback
                .as_ref()
                .is_none_or(|(last, _)| *last != playback)
        {
            let event = PlaybackStateEvt {
                playing: playback.playing,
                position_ms: ticks_to_ms(playback.position_ticks),
                updated_at_ms: if playback.updated_at_ticks == 0 {
                    unix_time_ms(observed_at)
                } else {
                    filetime_to_unix_ms(playback.updated_at_ticks)
                },
            };
            emit(&self.app, "playback-state", &event);
            snapshot.playback = Some((playback, event));
        }
        drop(events);

        if let Some((track, key, Some(cache_dir))) = new_track {
            self.request_lyrics(track, key, query, cache_dir)
                .context("starting the Spotify lyrics lookup")?;
        }
        Ok(())
    }

    fn request_lyrics(
        &mut self,
        track: Arc<TrackChanged>,
        track_key: String,
        query: TrackQuery,
        cache_dir: PathBuf,
    ) -> Result<()> {
        let client = match &self.client {
            Some(client) => client.clone(),
            None => self.client.insert(try_http_client()?).clone(),
        };
        let app = self.app.clone();
        let state = self.state.clone();
        let cache = LyricsCache::new(cache_dir.join("lyrics"));
        tauri::async_runtime::spawn(async move {
            let lines = match fetch_lyrics(&client, &cache, &query).await {
                LyricsResult::Synced(lines) => Some(lines),
                LyricsResult::NotFound => None,
            };
            let mut events = lock(&state.snapshot);
            if let Some(snapshot) = events.as_mut()
                && *lock(&state.current_track_key) == track_key
                // A previous play of this track or another album can share the same cache key.
                && snapshot.track.as_ref().is_some_and(|current| Arc::ptr_eq(current, &track))
            {
                let event = LyricsEvt { track_key, lines };
                emit(&app, "lyrics", &event);
                snapshot.lyrics = Some(event);
            }
        });
        Ok(())
    }
}

/// A track counts as new once Spotify reports a title and a real duration that differ
/// from the current track. Duration is part of the identity because Spotify can publish
/// the new title with the previous song timeline first; waiting for a non-zero duration
/// keeps the lyrics lookup from using a wrong or empty length.
pub(crate) fn is_new_track(current: Option<&TrackChanged>, query: &TrackQuery) -> bool {
    !query.title.is_empty()
        && query.duration_ms > 0
        && current.is_none_or(|track| {
            (&track.title, &track.artist, &track.album, track.duration_ms)
                != (&query.title, &query.artist, &query.album, query.duration_ms)
        })
}

fn cache_cover(properties: &MediaProperties, cache_dir: &Path) -> Result<Option<String>> {
    let thumbnail = match properties.Thumbnail() {
        Ok(thumbnail) => thumbnail,
        // WinRT represents an absent stream as a null interface.
        Err(err) if err.code() == E_POINTER => return Ok(None),
        Err(err) => return Err(err.into()),
    };
    let stream = thumbnail.OpenReadAsync()?.join()?;
    let size = u32::try_from(stream.Size()?).context("cover stream is too large")?;
    if size == 0 {
        return Ok(None);
    }
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let loaded = reader.LoadAsync(size)?.join()?;
    ensure!(loaded == size, "incomplete Spotify cover stream");
    let mut bytes = Vec::new();
    bytes.try_reserve_exact(size as usize)?;
    bytes.resize(size as usize, 0);
    reader.ReadBytes(&mut bytes)?;

    let digest = Sha256::digest(&bytes);
    let filename: String = digest[..8]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let path = std::path::absolute(cache_dir.join("covers").join(format!("{filename}.jpg")))?;
    if !path.try_exists()? {
        write_atomically(&path, &bytes)?;
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

fn unix_time_ms(time: SystemTime) -> u64 {
    match time.duration_since(UNIX_EPOCH) {
        Ok(elapsed) => u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX),
        Err(err) => {
            log::warn!("Could not convert the system clock to Unix time: {err}");
            0
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|err| {
        log::warn!("Recovering a poisoned Spotify media state lock");
        err.into_inner()
    })
}

fn emit(app: &AppHandle, name: &str, payload: impl Serialize + Clone) {
    // playback-state fires often; the rest mark session/track/lyrics transitions.
    if name != "playback-state" {
        log::info!("Media event: {name}");
    }
    if let Err(err) = app.emit(name, payload) {
        log::warn!("Could not emit the {name} event: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::{Arc, MediaState, TrackChanged, filetime_to_unix_ms, is_new_track, is_spotify_app_id, lock};
    use crate::lyrics::lrclib::TrackQuery;

    fn query(title: &str, duration_ms: u64) -> TrackQuery {
        TrackQuery { title: title.into(), artist: "A".into(), album: "B".into(), duration_ms }
    }

    fn track(title: &str, duration_ms: u64) -> TrackChanged {
        TrackChanged { title: title.into(), artist: "A".into(), album: "B".into(), duration_ms, cover_path: None }
    }

    #[test]
    fn late_cover_load_releases_snapshot_lock_and_rechecks_track_identity() {
        let state = MediaState::new();
        let first = Arc::new(track("Song", 200_000));
        lock(&state.snapshot).as_mut().unwrap().track = Some(Arc::clone(&first));

        let (expected, path) = state.read_late_cover(|| {
            let mut events = state.snapshot.try_lock().expect("snapshot must be available during I/O");
            // The replacement has the same metadata but is a different playback instance.
            events.as_mut().unwrap().track = Some(Arc::new(track("Song", 200_000)));
            Some("first.jpg".into())
        }).unwrap();
        assert!(Arc::ptr_eq(&expected, &first));
        {
            let mut events = lock(&state.snapshot);
            let snapshot = events.as_mut().unwrap();
            assert!(snapshot.accept_late_cover(&expected, path).is_none());
            assert!(snapshot.late_cover.is_none());
        }

        let (expected, path) = state.read_late_cover(|| Some("current.jpg".into())).unwrap();
        let mut events = lock(&state.snapshot);
        let snapshot = events.as_mut().unwrap();
        let cover = snapshot.accept_late_cover(&expected, path).unwrap();
        assert_eq!(cover.cover_path, "current.jpg");
        assert_eq!(snapshot.late_cover.as_deref(), Some("current.jpg"));
    }

    #[test]
    fn first_track_with_duration_is_new() {
        assert!(is_new_track(None, &query("Song", 200_000)));
    }

    #[test]
    fn track_without_duration_waits() {
        assert!(!is_new_track(None, &query("Song", 0)));
    }

    #[test]
    fn empty_title_is_not_a_track() {
        assert!(!is_new_track(None, &query("", 200_000)));
    }

    #[test]
    fn same_track_is_not_new() {
        assert!(!is_new_track(Some(&track("Song", 200_000)), &query("Song", 200_000)));
    }

    #[test]
    fn duration_update_after_skip_is_a_new_track() {
        // Spotify can report the new title with the previous song duration first.
        assert!(is_new_track(Some(&track("Song", 150_000)), &query("Song", 240_000)));
    }

    #[test]
    fn spotify_classic() {
        assert!(is_spotify_app_id("Spotify.exe"));
    }

    #[test]
    fn spotify_store() {
        assert!(is_spotify_app_id(
            "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"
        ));
    }

    #[test]
    fn case_insensitive() {
        assert!(is_spotify_app_id("sPoTiFy.ExE"));
        assert!(is_spotify_app_id(
            "spotifyab.SPOTIFYMUSIC_zpdnekdrzrea0!Spotify"
        ));
    }

    #[test]
    fn rejects_browsers() {
        assert!(!is_spotify_app_id("chrome.exe"));
        assert!(!is_spotify_app_id("msedge.exe"));
    }

    #[test]
    fn rejects_empty() {
        assert!(!is_spotify_app_id(""));
    }

    #[test]
    fn converts_filetime_to_unix_ms() {
        let unix_epoch = 116_444_736_000_000_000;
        assert_eq!(filetime_to_unix_ms(unix_epoch), 0);
        assert_eq!(filetime_to_unix_ms(unix_epoch + 10_000_000), 1_000);
        assert_eq!(filetime_to_unix_ms(unix_epoch - 1), 0);
        assert_eq!(filetime_to_unix_ms(i64::MIN), 0);
    }
}
