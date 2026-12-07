//! Finds a cover for a queued song.
//!
//! Spotify's window publishes names but no pictures, so a queued song's cover comes from Apple's
//! public iTunes Search (no key, no account). Only an exact match is used: the song title must
//! be the same words and the first artist must match, otherwise the row keeps its letter. This
//! sends the title and first artist of the next few songs to Apple; the setting can turn it off.

use std::{
    collections::HashMap,
    sync::{
        Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
};

use reqwest::Client;
use serde::Deserialize;

static ENABLED: AtomicBool = AtomicBool::new(true);

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

pub fn client() -> Option<Client> {
    Client::builder().user_agent("OrysStage/0.1").timeout(std::time::Duration::from_secs(5)).build().ok()
}

/// A song's identity for matching: its letters and digits, lower case, in any script.
pub fn normalize(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    #[serde(default)]
    pub track_name: String,
    #[serde(default)]
    pub artist_name: String,
    #[serde(default)]
    pub artwork_url100: String,
}

#[derive(Deserialize)]
struct Response {
    #[serde(default)]
    results: Vec<Hit>,
}

/// The cover of the hit that is this song by this artist, or `None`.
pub fn pick(hits: &[Hit], title: &str, artist: &str) -> Option<String> {
    let want_title = normalize(title);
    let want_artist = normalize(artist);
    if want_title.is_empty() || want_artist.is_empty() {
        return None;
    }
    hits.iter()
        .find(|hit| {
            let found = normalize(&hit.artist_name);
            normalize(&hit.track_name) == want_title
                && !hit.artwork_url100.is_empty()
                && !found.is_empty()
                && (found.contains(&want_artist) || want_artist.contains(&found))
        })
        .map(|hit| larger(&hit.artwork_url100))
}

/// The search returns a 100 px picture; the same file name with a bigger size is served too.
fn larger(url: &str) -> String {
    url.replace("100x100bb", "200x200bb")
}

/// Answers already found (or found missing), so a song is looked up once.
static CACHE: Mutex<Option<HashMap<String, Option<String>>>> = Mutex::new(None);
const CACHE_LIMIT: usize = 300;

fn key(title: &str, artist: &str) -> String {
    format!("{}\u{1}{}", normalize(title), normalize(artist))
}

/// `Some(answer)` when this song was looked up before.
pub fn cached(title: &str, artist: &str) -> Option<Option<String>> {
    CACHE.lock().unwrap_or_else(PoisonError::into_inner).as_ref()?.get(&key(title, artist)).cloned()
}

fn remember(title: &str, artist: &str, cover: Option<String>) {
    let mut guard = CACHE.lock().unwrap_or_else(PoisonError::into_inner);
    let map = guard.get_or_insert_with(HashMap::new);
    if map.len() >= CACHE_LIMIT {
        map.clear();
    }
    map.insert(key(title, artist), cover);
}

/// Looks the song up (once) and returns its cover. A failed request is not remembered, so it
/// is tried again the next time the song comes up.
pub async fn lookup(client: &Client, title: &str, artist: &str) -> Option<String> {
    if let Some(answer) = cached(title, artist) {
        return answer;
    }
    let response = client
        .get("https://itunes.apple.com/search")
        .query(&[("term", format!("{title} {artist}")), ("media", "music".into()), ("entity", "song".into()), ("limit", "10".into())])
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json::<Response>()
        .await
        .ok()?;
    let cover = pick(&response.results, title, artist);
    remember(title, artist, cover.clone());
    cover
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hit(track: &str, artist: &str) -> Hit {
        Hit { track_name: track.into(), artist_name: artist.into(), artwork_url100: "https://x/100x100bb.jpg".into() }
    }

    #[test]
    fn normalizing_ignores_case_and_punctuation_in_any_script() {
        assert_eq!(normalize("Don't Stop (Guitar Version)"), normalize("dont stop - guitar version"));
        assert_eq!(normalize("夜に駆ける!"), "夜に駆ける");
        assert_eq!(normalize("Çiçek"), "çiçek");
    }

    #[test]
    fn only_the_same_song_by_the_same_artist_gets_a_cover() {
        let hits = [hit("Teeth (Live)", "5 Seconds of Summer"), hit("Teeth", "Other Band"), hit("Teeth", "5 Seconds of Summer")];
        assert_eq!(pick(&hits, "Teeth", "5 Seconds of Summer").as_deref(), Some("https://x/200x200bb.jpg"));
        assert_eq!(pick(&hits[..2], "Teeth", "5 Seconds of Summer"), None);
    }

    #[test]
    fn a_hit_with_extra_artists_still_matches_the_first_one() {
        let hits = [hit("freaked out", "ptasinski & RJ Pasin")];
        assert!(pick(&hits, "freaked out", "ptasinski").is_some());
    }

    #[test]
    fn nothing_to_match_gives_nothing() {
        assert_eq!(pick(&[hit("A", "B")], "", "B"), None);
        assert_eq!(pick(&[hit("A", "B")], "A", ""), None);
    }

    #[test]
    fn blank_or_non_alphanumeric_artist_does_not_match_a_named_artist() {
        assert_eq!(pick(&[hit("Teeth", ""), hit("Teeth", "!?🎵")], "Teeth", "5 Seconds of Summer"), None);
    }
}
