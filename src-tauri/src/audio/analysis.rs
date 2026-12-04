//! Turns raw Spotify audio into a few numbers the scene can move to.

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioFrame {
    pub bass: f32,
    pub mid: f32,
    pub high: f32,
    pub energy: f32,
    pub beat: bool,
    pub beat_strength: f32,
}

use std::sync::Arc;

use rustfft::{Fft, FftPlanner, num_complex::Complex};

/// FFT window and hop (no overlap): ~21 ms at 48 kHz.
const WINDOW: usize = 1024;
/// Below this RMS-like level the signal counts as silence.
const SILENCE: f32 = 1e-4;
/// Loudness reference decays by this per hop (~13% per second at 48 kHz): quiet songs
/// still move, loud masters never pass 1.
const PEAK_DECAY: f32 = 0.997;
/// Shortest gap between two beats (no faster than ~330 BPM).
const MIN_BEAT_GAP: f32 = 0.18;

pub struct Analyzer {
    fft: Arc<dyn Fft<f32>>,
    hann: Vec<f32>,
    pending: Vec<f32>,
    spectrum: Vec<Complex<f32>>,
    bins: [(usize, usize); 4],
    hop_seconds: f32,
    level_peak: f32,
    bass_average: f32,
    since_beat: f32,
}

impl Analyzer {
    pub fn new(sample_rate: u32) -> Self {
        let bin_hz = sample_rate as f32 / WINDOW as f32;
        let bin = |hz: f32| ((hz / bin_hz).round() as usize).clamp(1, WINDOW / 2);
        let hann = (0..WINDOW)
            .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / WINDOW as f32).cos())
            .collect();
        Self {
            fft: FftPlanner::new().plan_fft_forward(WINDOW),
            hann,
            pending: Vec::with_capacity(WINDOW * 2),
            spectrum: vec![Complex::default(); WINDOW],
            // bass, mid, high, whole audible range
            bins: [
                (bin(20.0), bin(150.0)),
                (bin(150.0) + 1, bin(2_000.0)),
                (bin(2_000.0) + 1, bin(10_000.0)),
                (bin(20.0), bin(10_000.0)),
            ],
            hop_seconds: WINDOW as f32 / sample_rate as f32,
            level_peak: 0.0,
            bass_average: 0.0,
            since_beat: f32::MAX,
        }
    }

    /// Feeds mono samples; returns the frames for every full window they completed.
    pub fn push(&mut self, samples: &[f32]) -> Option<Vec<AudioFrame>> {
        self.pending.extend_from_slice(samples);
        let mut frames = Vec::new();
        while self.pending.len() >= WINDOW {
            let window: Vec<f32> = self.pending.drain(..WINDOW).collect();
            frames.push(self.analyse(&window));
        }
        (!frames.is_empty()).then_some(frames)
    }

    fn analyse(&mut self, window: &[f32]) -> AudioFrame {
        for ((slot, sample), weight) in self.spectrum.iter_mut().zip(window).zip(&self.hann) {
            *slot = Complex::new(sample * weight, 0.0);
        }
        self.fft.process(&mut self.spectrum);

        let band = |(from, to): (usize, usize), spectrum: &[Complex<f32>]| {
            (spectrum[from..=to].iter().map(|c| c.norm_sqr()).sum::<f32>()).sqrt() / WINDOW as f32
        };
        let [bass, mid, high, level] = self.bins.map(|range| band(range, &self.spectrum));
        self.since_beat += self.hop_seconds;

        if level < SILENCE {
            self.bass_average *= 0.9;
            return AudioFrame::default();
        }
        self.level_peak = level.max(self.level_peak * PEAK_DECAY);
        let norm = |v: f32| (v / self.level_peak).clamp(0.0, 1.0);
        let (bass, mid, high, energy) = (norm(bass), norm(mid), norm(high), norm(level));

        // Onset: bass jumps well above its recent average, with a minimum gap.
        let rise = bass - self.bass_average;
        let beat = bass > 0.25 && bass > self.bass_average * 1.4 + 0.08 && self.since_beat >= MIN_BEAT_GAP;
        if beat {
            self.since_beat = 0.0;
        }
        self.bass_average += 0.12 * (bass - self.bass_average);

        AudioFrame {
            bass,
            mid,
            high,
            energy,
            beat,
            beat_strength: if beat { (rise / 0.5).clamp(0.0, 1.0) } else { 0.0 },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    const RATE: u32 = 48_000;

    fn sine(freq: f32, seconds: f32, amp: f32) -> Vec<f32> {
        (0..(RATE as f32 * seconds) as usize)
            .map(|i| amp * (TAU * freq * i as f32 / RATE as f32).sin())
            .collect()
    }

    fn run(samples: &[f32]) -> Vec<AudioFrame> {
        let mut analyzer = Analyzer::new(RATE);
        samples.chunks(480).filter_map(|chunk| analyzer.push(chunk)).flatten().collect()
    }

    fn average(frames: &[AudioFrame], f: impl Fn(&AudioFrame) -> f32) -> f32 {
        let tail = &frames[frames.len() / 2..];
        tail.iter().map(&f).sum::<f32>() / tail.len() as f32
    }

    #[test]
    fn low_tone_lights_the_bass_band() {
        let frames = run(&sine(60.0, 2.0, 0.5));
        assert!(average(&frames, |f| f.bass) > 0.5);
        assert!(average(&frames, |f| f.high) < 0.1);
    }

    #[test]
    fn high_tone_lights_the_high_band() {
        let frames = run(&sine(5_000.0, 2.0, 0.5));
        assert!(average(&frames, |f| f.high) > 0.5);
        assert!(average(&frames, |f| f.bass) < 0.1);
    }

    #[test]
    fn silence_is_zero_and_never_beats() {
        let frames = run(&vec![0.0; RATE as usize * 2]);
        assert!(frames.iter().all(|f| f.energy < 0.01 && !f.beat));
    }

    #[test]
    fn kick_train_at_120_bpm_beats_twice_a_second() {
        // A 55 Hz kick with a fast decay every 0.5 s, for 6 s.
        let mut samples = vec![0.0f32; RATE as usize * 6];
        for start in (0..samples.len()).step_by(RATE as usize / 2) {
            for i in 0..(RATE as usize / 8) {
                if let Some(s) = samples.get_mut(start + i) {
                    let t = i as f32 / RATE as f32;
                    *s = 0.9 * (-t * 25.0).exp() * (TAU * 55.0 * t).sin();
                }
            }
        }
        let frames = run(&samples);
        let beats = frames.iter().filter(|f| f.beat).count();
        assert!((10..=13).contains(&beats), "beats: {beats}");
    }

    #[test]
    fn loud_noise_never_exceeds_one() {
        let mut seed = 1u32;
        let noise: Vec<f32> = (0..RATE as usize * 3)
            .map(|_| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (seed >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0
            })
            .collect();
        for f in run(&noise) {
            for v in [f.bass, f.mid, f.high, f.energy, f.beat_strength] {
                assert!((0.0..=1.0).contains(&v), "{f:?}");
            }
        }
    }
}
