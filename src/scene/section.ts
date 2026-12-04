import type { AudioFeatures } from "../scenes/camera";

/**
 * Where the song is right now, from the live audio (~30 frames a second):
 * - "calm": kicks and bass have dropped away (verse, breakdown, intro);
 * - "hook": the song is at full force (chorus, drop);
 * - "normal": everything between.
 *
 * Loudness differs from song to song, so levels are measured against the song's own recent
 * peak, not fixed numbers. A slow average (~3 s) ignores single hits; the mode only changes
 * after the new level has held for a while, so it never flickers between lines.
 */
export type Section = "calm" | "normal" | "hook";

/** Seconds the average looks back over. */
const SMOOTH_S = 3;
/** The peak forgets with this half-life (s), so a quiet song still finds its own hook. */
const PEAK_HALF_LIFE_S = 40;
const CALM_BELOW = 0.42;
const HOOK_ABOVE = 0.8;
/** Hard beats a second (smoothed) that a hook needs: drums are really driving. */
const HOOK_BEATS = 1.2;
/** A new section must hold this long (s) before it takes over. */
const HOLD_S = 2.5;
/** Listening time before the first call: the peak needs a few seconds to mean anything. */
const WARM_UP_S = 8;

export class SectionTracker {
  private level = 0;
  private peak = 0;
  private beats = 0;
  private last = -1;
  private current: Section = "normal";
  private pending: Section = "normal";
  private pendingSince = 0;
  private heard = 0;

  get section(): Section {
    return this.current;
  }

  update(f: AudioFeatures, now: number): Section {
    const dt = this.last < 0 ? 1 / 30 : Math.min(0.5, Math.max(0, now - this.last));
    this.last = now;
    this.heard += dt;
    // Bass carries kicks; energy carries everything else. Bass weighs more: "the kicks slow down".
    const drive = 0.6 * f.bass + 0.4 * f.energy;
    const a = 1 - Math.exp(-dt / SMOOTH_S);
    this.level += (drive - this.level) * a;
    this.beats += ((f.beat && f.beatStrength >= 0.5 ? 1 / dt : 0) - this.beats) * a;
    this.peak = Math.max(this.level, this.peak * Math.pow(0.5, dt / PEAK_HALF_LIFE_S));

    const ratio = this.peak > 0.02 ? this.level / this.peak : 0;
    if (this.heard < WARM_UP_S) return this.current;
    const next: Section = ratio < CALM_BELOW ? "calm" : ratio > HOOK_ABOVE && this.beats >= HOOK_BEATS ? "hook" : "normal";
    if (next !== this.pending) {
      this.pending = next;
      this.pendingSince = now;
    } else if (next !== this.current && now - this.pendingSince >= HOLD_S) {
      this.current = next;
    }
    return this.current;
  }
}
