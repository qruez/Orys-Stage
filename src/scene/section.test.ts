import { describe, expect, it } from "vitest";
import { SectionTracker } from "./section";

/** Feeds `seconds` of audio at 30 frames a second; a beat every `beatEvery` seconds. */
function play(t: SectionTracker, from: number, seconds: number, bass: number, beatEvery = 0) {
  let section = t.section;
  for (let i = 0; i < seconds * 30; i++) {
    const now = from + i / 30;
    const beat = beatEvery > 0 && i % Math.round(beatEvery * 30) === 0;
    section = t.update({ bass, mid: bass, high: bass, energy: bass, beat, beatStrength: beat ? 0.9 : 0 }, now);
  }
  return section;
}

describe("SectionTracker", () => {
  it("stays normal while it warms up", () => {
    const t = new SectionTracker();
    expect(play(t, 0, 5, 0.9, 0.5)).toBe("normal");
  });

  it("finds the hook when drums drive at the song's peak, and calm when they drop", () => {
    const t = new SectionTracker();
    play(t, 0, 20, 0.5, 0.5);
    expect(play(t, 20, 20, 0.9, 0.5)).toBe("hook");
    expect(play(t, 40, 20, 0.15)).toBe("calm");
  });

  it("does not call a loud passage without beats a hook", () => {
    const t = new SectionTracker();
    play(t, 0, 20, 0.5);
    expect(play(t, 20, 20, 0.9)).toBe("normal");
  });

  it("ignores a short dip", () => {
    const t = new SectionTracker();
    play(t, 0, 30, 0.8, 0.5);
    const before = t.section;
    play(t, 30, 1, 0);
    expect(t.section).toBe(before);
  });
});
