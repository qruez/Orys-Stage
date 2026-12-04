use serde::{Deserialize, Serialize};

pub mod lrc;
pub mod lrclib;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Word {
    pub start_ms: u64,
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct LyricLine {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    pub words: Vec<Word>,
    /// Word times come from the lyrics file (enhanced LRC), not from our proportional guess.
    /// Cached lyrics from before this field read as false.
    #[serde(default)]
    pub word_timed: bool,
}
