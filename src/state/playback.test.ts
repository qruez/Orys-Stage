import { describe, expect, it } from "vitest";
import type { LyricLine } from "../ipc";
import { findLineIndex, PlaybackClock } from "./playback";

describe("PlaybackClock", () => {
  it("extrapolates while playing", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 1000, updatedAtMs: 0 });

    expect(clock.positionAt(500)).toBe(1500);
  });

  it("frozen when paused", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: false, positionMs: 1000, updatedAtMs: 0 });

    expect(clock.positionAt(5000)).toBe(1000);
    expect(clock.playing).toBe(false);
  });

  it("detects seek", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 1000, updatedAtMs: 0 });

    expect(clock.update({ playing: true, positionMs: 20000, updatedAtMs: 1000 }))
      .toEqual({ seeked: true });
  });

  it("normal drift is not a seek", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 1000, updatedAtMs: 0 });

    expect(clock.update({ playing: true, positionMs: 2800, updatedAtMs: 1000 }))
      .toEqual({ seeked: false });
  });

  it("first update is not a seek", () => {
    const clock = new PlaybackClock();

    expect(clock.update({ playing: true, positionMs: 20000, updatedAtMs: 1000 }))
      .toEqual({ seeked: false });
  });

  it("clamps to duration when set", () => {
    const clock = new PlaybackClock();
    clock.setDuration(3000);
    clock.update({ playing: true, positionMs: 2500, updatedAtMs: 0 });

    expect(clock.positionAt(10000)).toBe(3000);
  });

  it("never negative", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 0, updatedAtMs: 0 });

    expect(clock.positionAt(-100)).toBe(0);
  });
});

describe("PlaybackClock display", () => {
  it("follows the frame clock with the wall-clock offset sampled at the update", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 1000, updatedAtMs: 5000 }, 100, 5100);

    expect(clock.displayAt(100)).toBe(1100);
    expect(clock.displayAt(116)).toBe(1116);
  });

  it("slews a late update in instead of jumping, and never runs backwards", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 1000, updatedAtMs: 0 }, 0, 0);
    expect(clock.displayAt(0)).toBe(1000);

    clock.update({ playing: true, positionMs: 1300, updatedAtMs: 0 }, 0, 0);
    const shown = clock.displayAt(16);
    expect(shown).toBeGreaterThan(1016);
    expect(shown).toBeLessThan(1316);
  });

  it("slews a backward correction without moving backwards", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 1000, updatedAtMs: 0 }, 0, 0);
    clock.displayAt(0);

    clock.update({ playing: true, positionMs: 800, updatedAtMs: 0 }, 0, 0);
    expect(clock.displayAt(100)).toBeGreaterThan(1000);
  });

  it("snaps on a seek and when resynced", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 1000, updatedAtMs: 0 }, 0, 0);
    clock.displayAt(0);

    expect(clock.update({ playing: true, positionMs: 20000, updatedAtMs: 0 }, 16, 16)).toEqual({ seeked: true });
    expect(clock.displayAt(16)).toBe(20016);
    expect(clock.snapAt(40)).toBe(20040);
  });

  it("snaps after a gap with no frames, such as a pause", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: true, positionMs: 1000, updatedAtMs: 0 }, 0, 0);
    clock.displayAt(0);

    expect(clock.displayAt(1200)).toBe(2200);
  });

  it("holds still while paused", () => {
    const clock = new PlaybackClock();
    clock.update({ playing: false, positionMs: 1000, updatedAtMs: 0 }, 0, 0);

    expect(clock.displayAt(500)).toBe(1000);
  });
});

describe("findLineIndex", () => {
  const lines: LyricLine[] = [
    { start_ms: 1000, end_ms: 3000, text: "First", words: [] },
    { start_ms: 3000, end_ms: 5000, text: "Second", words: [] },
    { start_ms: 5000, end_ms: 7000, text: "Third", words: [] },
  ];

  it.each([
    [500, -1],
    [1000, 0],
    [2999, 0],
    [3000, 1],
    [6000, 2],
    [99999, 2],
  ])("returns %i ms lookup as index %i", (ms, index) => {
    expect(findLineIndex(lines, ms)).toBe(index);
  });

  it("returns -1 for an empty array", () => {
    expect(findLineIndex([], 1000)).toBe(-1);
  });
});
