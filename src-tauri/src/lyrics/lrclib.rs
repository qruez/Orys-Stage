use super::{LyricLine, lrc::parse_lrc};
use crate::config::write_atomically;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fmt::Write, fs, path::PathBuf, time::Duration};

pub const USER_AGENT: &str = "OrysStage/0.1 (+https://github.com/qruez/Orys-Stage)";
const API_BASE: &str = "https://lrclib.net/api";

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LrclibRecord {
    pub id: i64,
    pub track_name: String,
    pub artist_name: String,
    pub album_name: Option<String>,
    pub duration: f64,
    pub synced_lyrics: Option<String>,
}

#[derive(Clone, Debug)]
pub struct TrackQuery {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum LyricsResult {
    Synced(Vec<LyricLine>),
    NotFound,
}

fn normalized_name(name: &str) -> String {
    name.trim().to_lowercase()
}

fn rounded_seconds(duration_ms: u64) -> u64 {
    duration_ms / 1_000 + u64::from(duration_ms % 1_000 >= 500)
}

pub fn cache_key(q: &TrackQuery) -> String {
    let input = format!(
        "{}|{}|{}",
        normalized_name(&q.artist),
        normalized_name(&q.title),
        rounded_seconds(q.duration_ms),
    );
    let digest = Sha256::digest(input);
    let mut key = String::with_capacity(32);
    for byte in &digest[..16] {
        write!(key, "{byte:02x}").expect("writing to a String cannot fail");
    }
    key
}

fn synced_lyrics(record: &LrclibRecord) -> Option<&str> {
    record
        .synced_lyrics
        .as_deref()
        .filter(|lyrics| !lyrics.trim().is_empty())
}

pub fn choose_best<'a>(candidates: &'a [LrclibRecord], q: &TrackQuery) -> Option<&'a LrclibRecord> {
    let artist = normalized_name(&q.artist);
    let title = normalized_name(&q.title);

    candidates
        .iter()
        .filter_map(|record| {
            synced_lyrics(record)?;
            let diff = (record.duration * 1_000.0 - q.duration_ms as f64).abs();
            (diff <= 3_000.0).then(|| {
                let exact = normalized_name(&record.artist_name) == artist
                    && normalized_name(&record.track_name) == title;
                (record, exact, diff)
            })
        })
        .min_by(|(_, exact_a, diff_a), (_, exact_b, diff_b)| {
            exact_b.cmp(exact_a).then_with(|| diff_a.total_cmp(diff_b))
        })
        .map(|(record, _, _)| record)
}

pub struct LyricsCache {
    pub dir: PathBuf,
}

impl LyricsCache {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    pub fn get(&self, key: &str) -> Option<LyricsResult> {
        let bytes = fs::read(self.dir.join(format!("{key}.json"))).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub fn put(&self, key: &str, result: &LyricsResult) {
        if let Ok(bytes) = serde_json::to_vec(result) {
            let _ = write_atomically(&self.dir.join(format!("{key}.json")), &bytes);
        }
    }
}

pub fn http_client() -> Client {
    try_http_client().expect("could not build the LRCLIB HTTP client")
}

pub(crate) fn try_http_client() -> reqwest::Result<Client> {
    Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(5))
        .build()
}

pub async fn fetch_lyrics(client: &Client, cache: &LyricsCache, q: &TrackQuery) -> LyricsResult {
    let key = cache_key(q);
    if let Some(result) = cache.get(&key) {
        return result;
    }

    let Some(result) = fetch_uncached(client, q).await else {
        log::warn!("Lyrics lookup failed for \"{} - {}\" (network error or lrclib.net unreachable)", q.artist, q.title);
        return LyricsResult::NotFound;
    };
    match &result {
        LyricsResult::Synced(lines) => log::info!("Lyrics found for \"{} - {}\" ({} lines)", q.artist, q.title, lines.len()),
        LyricsResult::NotFound => log::info!("No synced lyrics on lrclib.net for \"{} - {}\"", q.artist, q.title),
    }
    if cacheable(q, &result) {
        cache.put(&key, &result);
    }
    result
}

/// A miss for a query without a known duration may be a false miss; never pin it.
pub fn cacheable(q: &TrackQuery, result: &LyricsResult) -> bool {
    q.duration_ms > 0 || matches!(result, LyricsResult::Synced(_))
}

// Only completed lookups produce a cacheable result.
async fn fetch_uncached(client: &Client, q: &TrackQuery) -> Option<LyricsResult> {
    let duration = rounded_seconds(q.duration_ms).to_string();
    let response = client
        .get(format!("{API_BASE}/get"))
        .query(&[
            ("track_name", q.title.as_str()),
            ("artist_name", q.artist.as_str()),
            ("album_name", q.album.as_str()),
            ("duration", duration.as_str()),
        ])
        .send()
        .await
        .ok()?;
    match response.status() {
        StatusCode::OK => {
            let record: LrclibRecord = response.json().await.ok()?;
            if let Some(lyrics) = synced_lyrics(&record) {
                return Some(LyricsResult::Synced(parse_lrc(lyrics, q.duration_ms)));
            }
        }
        StatusCode::NOT_FOUND => {}
        _ => return None,
    }

    let response = client
        .get(format!("{API_BASE}/search"))
        .query(&[("track_name", &q.title), ("artist_name", &q.artist)])
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let records: Vec<LrclibRecord> = response.json().await.ok()?;
    let best = choose_best(&records, q).and_then(synced_lyrics);
    Some(best.map_or(LyricsResult::NotFound, |lyrics| {
        LyricsResult::Synced(parse_lrc(lyrics, q.duration_ms))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn search_records() -> Vec<LrclibRecord> {
        serde_json::from_str(include_str!("../../tests/fixtures/lrclib_search.json")).unwrap()
    }

    fn query(duration_ms: u64) -> TrackQuery {
        TrackQuery {
            title: "Test Song".into(),
            artist: "Test Artist".into(),
            album: "Test Album".into(),
            duration_ms,
        }
    }

    #[test]
    fn choose_best_prefers_close_duration() {
        let mut records = search_records();
        let mut q = query(201_400);
        assert_eq!(choose_best(&records, &q).unwrap().id, 2);

        let mut fuzzy = records[1].clone();
        fuzzy.id = 4;
        fuzzy.artist_name = "Another Artist".into();
        fuzzy.duration = 201.4;
        records.insert(0, fuzzy);
        q.artist = " test artist ".into();
        q.title = "TEST SONG".into();
        assert_eq!(choose_best(&records, &q).unwrap().id, 2);
    }

    #[test]
    fn choose_best_rejects_over_3s() {
        let records = search_records();

        assert!(choose_best(&records, &query(210_000)).is_none());
        assert!(choose_best(&records, &query(204_501)).is_none());
        assert_eq!(choose_best(&records, &query(204_500)).unwrap().id, 2);
    }

    #[test]
    fn choose_best_skips_unsynced() {
        let mut records = search_records();
        assert_eq!(choose_best(&records, &query(200_200)).unwrap().id, 1);

        records[2].synced_lyrics = Some(" \n ".into());
        assert_eq!(choose_best(&records, &query(200_200)).unwrap().id, 1);
    }

    #[test]
    fn notfound_without_duration_is_not_cacheable() {
        assert!(!cacheable(&query(0), &LyricsResult::NotFound));
        assert!(cacheable(&query(200_000), &LyricsResult::NotFound));
        assert!(cacheable(&query(0), &LyricsResult::Synced(Vec::new())));
    }

    #[test]
    fn cache_roundtrip_synced_and_notfound() {
        let dir = tempdir().unwrap();
        let cache_dir = dir.path().join("lyrics");
        let cache = LyricsCache::new(cache_dir.clone());
        let synced = LyricsResult::Synced(parse_lrc("[00:01.00]First line", 2_000));

        assert_eq!(cache.get("synced"), None);
        cache.put("synced", &synced);
        cache.put("missing", &LyricsResult::NotFound);

        let reopened = LyricsCache::new(cache_dir);
        assert_eq!(reopened.get("synced"), Some(synced));
        assert_eq!(reopened.get("missing"), Some(LyricsResult::NotFound));
    }

    #[test]
    fn cache_key_stable_across_case_and_whitespace() {
        let first = TrackQuery {
            artist: " Test Artist ".into(),
            title: " Test Song ".into(),
            ..query(200_400)
        };
        let second = TrackQuery {
            artist: "test artist".into(),
            title: "test song".into(),
            ..query(199_600)
        };

        assert_eq!(cache_key(&first), cache_key(&second));
        assert_eq!(cache_key(&first), "afc297931d21493526a6a91d57984cb5");
    }

    #[test]
    fn parses_get_fixture() {
        let record: LrclibRecord =
            serde_json::from_str(include_str!("../../tests/fixtures/lrclib_get.json")).unwrap();

        assert_eq!(record.id, 1);
        assert_eq!(record.track_name, "Test Song");
        assert_eq!(record.artist_name, "Test Artist");
        assert_eq!(record.album_name.as_deref(), Some("Test Album"));
        assert_eq!(record.duration, 200.0);
        assert_eq!(
            record.synced_lyrics.as_deref(),
            Some("[00:01.00]First line\n[00:03.50]Second line")
        );
    }

    #[tokio::test]
    #[ignore]
    async fn live_fetch_known_song() {
        let dir = tempdir().unwrap();
        let cache = LyricsCache::new(dir.path().to_path_buf());
        let q = TrackQuery {
            title: "Blinding Lights".into(),
            artist: "The Weeknd".into(),
            album: "After Hours".into(),
            duration_ms: 200_040,
        };

        let result = fetch_lyrics(&http_client(), &cache, &q).await;

        assert!(matches!(result, LyricsResult::Synced(lines) if lines.len() > 10));
    }
}
