import { describe, expect, it } from "vitest";
import type { AudioFeatures } from "./camera";
import { DropDetector } from "./drop";

const frame = (bass: number): AudioFeatures => ({ bass, mid: 0, high: 0, energy: bass, beat: false, beatStrength: 0 });

/** Feeds `seconds` of constant bass at 30 Hz from `t`; returns the drop times and the end time. */
function feed(d: DropDetector, t: number, seconds: number, bass: number): { drops: number[]; t: number } {
  const drops: number[] = [];
  for (let i = 0; i < seconds * 30; i++) {
    t += 1 / 30;
    if (d.push(frame(bass), t)) drops.push(t);
  }
  return { drops, t };
}

describe("DropDetector", () => {
  it("fires once when heavy bass hits after a quiet stretch", () => {
    const d = new DropDetector();
    let r = feed(d, 0, 10, 0.15);
    expect(r.drops).toEqual([]);
    r = feed(d, r.t, 3, 0.95);
    expect(r.drops).toHaveLength(1);
    expect(r.drops[0] - 10).toBeLessThan(0.6);
  });

  it("does not fire when the song was loud all along", () => {
    const d = new DropDetector();
    expect(feed(d, 0, 20, 0.9).drops).toEqual([]);
  });

  it("waits for the cooldown before the next drop", () => {
    const d = new DropDetector();
    let r = feed(d, 0, 10, 0.1);
    r = feed(d, r.t, 1, 0.95);
    expect(r.drops).toHaveLength(1);
    r = feed(d, r.t, 3, 0.05);
    r = feed(d, r.t, 1, 0.95);
    expect(r.drops).toEqual([]);
  });

  it("ignores a single loud frame (a click, not a drop)", () => {
    const d = new DropDetector();
    let r = feed(d, 0, 10, 0.1);
    expect(d.push(frame(1), r.t + 1 / 30)).toBe(false);
  });
});
