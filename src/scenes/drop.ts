import type { AudioFeatures } from "./camera";

/**
 * Finds the "drop": the moment heavy low end arrives after a quieter stretch. Two running
 * averages of the bass, a slow one (the song's recent mood) and a fast one (right now):
 * a drop is the fast one jumping high while the slow one is still low.
 */
export class DropDetector {
  private slow = 0;
  private fast = 0;
  private last: number | null = null;
  /** When listening began: no drop until the slow average has heard a few seconds. */
  private since: number | null = null;
  private lastDrop = -Infinity;

  constructor(
    private readonly opts = { slowS: 5, fastS: 0.25, high: 0.62, quiet: 0.38, cooldownS: 24 },
  ) {}

  /** Feed one audio frame at `now` (seconds). Returns true on the frame a drop starts. */
  push(f: AudioFeatures, now: number): boolean {
    const dt = this.last === null ? 0 : Math.max(0, Math.min(1, now - this.last));
    this.last = now;
    this.since ??= now;
    const bass = Math.min(1, Math.max(0, f.bass));
    const quietBefore = this.slow;
    this.slow += (bass - this.slow) * (1 - Math.exp(-dt / this.opts.slowS));
    this.fast += (bass - this.fast) * (1 - Math.exp(-dt / this.opts.fastS));
    if (now - this.since < this.opts.slowS || now - this.lastDrop < this.opts.cooldownS) return false;
    if (this.fast >= this.opts.high && quietBefore <= this.opts.quiet) {
      this.lastDrop = now;
      return true;
    }
    return false;
  }
}
