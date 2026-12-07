import type { LyricLine, PlaybackState } from "../ipc";

/** A jump larger than this, against the extrapolated position, is a seek and is shown at once. */
const SEEK_MS = 1500;
/** An error of this size changes the playback rate by 1x (rate = 1 + error / SLEW_MS), so it settles in about this long. */
const SLEW_MS = 250;
/** Longest gap between two displayed frames that still counts as continuous playback. */
const STALE_MS = 250;
const MIN_RATE = 0.5;
const MAX_RATE = 1.5;

export class PlaybackClock {
  private state?: PlaybackState;
  private durationMs = Infinity;
  /** Wall clock minus performance clock, sampled when the last state arrived. */
  private epochOffsetMs = 0;
  private shown?: { ms: number; atPerf: number };

  update(state: PlaybackState, nowPerfMs = performance.now(), nowEpochMs = Date.now()): { seeked: boolean } {
    const seeked = this.state !== undefined
      && Math.abs(state.positionMs - this.positionAt(state.updatedAtMs)) > SEEK_MS;

    this.state = state;
    this.epochOffsetMs = nowEpochMs - nowPerfMs;
    if (seeked) this.shown = undefined;
    return { seeked };
  }

  setDuration(ms: number): void {
    this.durationMs = ms > 0 ? ms : Infinity;
  }

  /** Position extrapolated from the last state, at a wall-clock time. */
  positionAt(nowEpochMs: number): number {
    if (this.state === undefined) {
      return 0;
    }

    const { playing, positionMs, updatedAtMs } = this.state;
    const elapsedMs = playing ? nowEpochMs - updatedAtMs : 0;
    return Math.min(this.durationMs, Math.max(0, positionMs + elapsedMs));
  }

  /** Exact position at a performance-clock time, re-anchoring the display. Use for seeks and resyncs. */
  snapAt(nowPerfMs: number): number {
    this.shown = undefined;
    return this.displayAt(nowPerfMs);
  }

  /**
   * Position to draw at a performance-clock time (a requestAnimationFrame timestamp).
   * Late or early SMTC updates are slewed in, so the lyrics never jump and never run backwards.
   * Only a seek snaps.
   */
  displayAt(nowPerfMs: number): number {
    const target = this.positionAt(nowPerfMs + this.epochOffsetMs);
    const previous = this.shown;
    this.shown = { ms: target, atPerf: nowPerfMs };
    if (previous === undefined || !this.playing) return target;

    // Gliding needs samples from consecutive frames. After a pause or a background gap, snap.
    const elapsed = nowPerfMs - previous.atPerf;
    if (elapsed < 0 || elapsed > STALE_MS) return target;
    const error = target - (previous.ms + elapsed);
    if (Math.abs(error) >= SEEK_MS) return target;

    const rate = Math.min(MAX_RATE, Math.max(MIN_RATE, 1 + error / SLEW_MS));
    const ms = Math.min(this.durationMs, Math.max(0, previous.ms + elapsed * rate));
    this.shown = { ms, atPerf: nowPerfMs };
    return ms;
  }

  get playing(): boolean {
    return this.state?.playing ?? false;
  }
}

export function findLineIndex(lines: LyricLine[], ms: number): number {
  let low = 0;
  let high = lines.length;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (lines[mid].start_ms <= ms) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  return low - 1;
}
