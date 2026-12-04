import type { LyricLine, PlaybackState } from "../ipc";

export class PlaybackClock {
  private state?: PlaybackState;
  private durationMs = Infinity;

  update(state: PlaybackState): { seeked: boolean } {
    const seeked = this.state !== undefined
      && Math.abs(state.positionMs - this.positionAt(state.updatedAtMs)) > 1500;

    this.state = state;
    return { seeked };
  }

  setDuration(ms: number): void {
    this.durationMs = ms > 0 ? ms : Infinity;
  }

  positionAt(nowEpochMs: number): number {
    if (this.state === undefined) {
      return 0;
    }

    const { playing, positionMs, updatedAtMs } = this.state;
    const elapsedMs = playing ? nowEpochMs - updatedAtMs : 0;
    return Math.min(this.durationMs, Math.max(0, positionMs + elapsedMs));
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
