import { describe, expect, it, vi } from "vitest";
import { kickEnvelope, type AudioFeatures } from "../camera";
import { ANGLE_PRESETS, LiveDirector } from "./director";

const silence: AudioFeatures = { bass: 0, mid: 0, high: 0, energy: 0, beat: false, beatStrength: 0 };
const beat = (beatStrength: number): AudioFeatures => ({ ...silence, beat: true, beatStrength });

function seededRandom() {
  let seed = 1;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function feedBass(director: LiveDirector, start: number, seconds: number, bass: number) {
  return Array.from({ length: seconds * 60 }, (_, frame) =>
    director.update({ ...silence, bass }, start + frame / 60),
  );
}

describe("LiveDirector", () => {
  it("has four distinct presets within the angle limits", () => {
    expect(ANGLE_PRESETS).toHaveLength(4);
    expect(new Set(ANGLE_PRESETS.map(({ yawDeg, pitchDeg }) => `${yawDeg},${pitchDeg}`)).size).toBe(4);
    for (const { yawDeg, pitchDeg } of ANGLE_PRESETS) {
      expect(Math.abs(yawDeg)).toBeLessThanOrEqual(12);
      expect(Math.abs(pitchDeg)).toBeLessThanOrEqual(4);
    }
  });

  it("keeps the pose and burst count within bounds over 60 seconds of random audio", () => {
    const random = seededRandom();
    const director = new LiveDirector({ random: seededRandom() });
    let recentBursts: number[] = [];

    for (let frame = 0; frame < 60 * 60; frame++) {
      const now = frame / 60;
      const { pose, events } = director.update({
        bass: random(), mid: random(), high: random(), energy: random(),
        beat: random() < 0.2, beatStrength: random(),
      }, now);

      expect(Math.abs(pose.yawDeg)).toBeLessThanOrEqual(12);
      expect(Math.abs(pose.pitchDeg)).toBeLessThanOrEqual(4);
      expect(pose.dolly).toBeGreaterThanOrEqual(0);
      expect(pose.dolly).toBeLessThanOrEqual(1);
      recentBursts = [...recentBursts.filter((at) => now - at <= 1), ...events.map(() => now)];
      expect(recentBursts.length).toBeLessThanOrEqual(3);
    }
  });

  it("emits shock from strength 0.7 with a 1.6 second cooldown", () => {
    const director = new LiveDirector();

    expect(director.update({ ...silence, beatStrength: 1 }, 0).events).toEqual([]);
    expect(director.update(beat(0.7), 0).events).toEqual(["shock"]);
    expect(director.update(beat(1), 1.59).events).toEqual([]);
    expect(director.update(beat(1), 1.6).events).toEqual(["shock"]);
  });

  it("emits sparks from strength 0.4 up to 0.7 with a 0.5 second cooldown", () => {
    const director = new LiveDirector();

    expect(director.update(beat(0.39), 0).events).toEqual([]);
    expect(director.update(beat(0.4), 0).events).toEqual(["sparks"]);
    expect(director.update(beat(0.69), 0.49).events).toEqual([]);
    expect(director.update(beat(0.69), 0.5).events).toEqual(["sparks"]);
  });

  it("emits an explosion on a drop and eases to a different preset in 0.35 seconds", () => {
    const random = vi.fn(() => 0);
    const director = new LiveDirector({ random });
    const quiet = feedBass(director, 0, 6, 0.2);
    const loud = feedBass(director, 6, 1, 0.9);
    const drop = loud.findIndex(({ events }) => events.includes("explosion"));

    expect(quiet.flatMap(({ events }) => events)).toEqual([]);
    expect(loud.flatMap(({ events }) => events)).toEqual(["explosion"]);
    expect(random).toHaveBeenCalledTimes(1);

    const initialPitch = quiet[0].pose.pitchDeg;
    const midPitch = loud[drop + 10].pose.pitchDeg;
    const settledPitch = loud[drop + 21].pose.pitchDeg;
    expect(loud[drop].pose.pitchDeg).toBe(initialPitch);
    expect(settledPitch).not.toBe(initialPitch);
    expect(ANGLE_PRESETS.some(({ pitchDeg }) => pitchDeg === settledPitch)).toBe(true);
    expect(Math.abs(midPitch - initialPitch)).toBeGreaterThan(0);
    expect(Math.abs(midPitch - initialPitch)).toBeLessThan(Math.abs(settledPitch - initialPitch));
  });

  it("holds the preset during the six-second drop cooldown and changes again afterwards", () => {
    const random = vi.fn(() => 0);
    const director = new LiveDirector({ random });
    feedBass(director, 0, 6, 0.2);
    const first = feedBass(director, 6, 1, 0.9);
    feedBass(director, 7, 3, 0.2);
    const early = feedBass(director, 10, 1, 0.9);

    expect(early.flatMap(({ events }) => events)).toEqual([]);
    expect(early.every(({ pose }) => pose.pitchDeg === first[59].pose.pitchDeg)).toBe(true);
    expect(random).toHaveBeenCalledTimes(1);

    feedBass(director, 11, 3, 0.2);
    const later = feedBass(director, 14, 1, 0.9);
    expect(later.flatMap(({ events }) => events)).toEqual(["explosion"]);
    expect(later[59].pose.pitchDeg).not.toBe(first[59].pose.pitchDeg);
    expect(random).toHaveBeenCalledTimes(2);
  });

  it("shares the rolling three-burst limit between track changes and beat events", () => {
    const director = new LiveDirector();

    expect(director.update(beat(0.4), 0.25).events).toEqual(["sparks"]);
    expect(director.trackChanged(0.5)).toEqual(["hazeRoll"]);
    expect(director.update(beat(0.7), 0.75).events).toEqual(["shock"]);
    expect(director.trackChanged(1)).toEqual([]);
    expect(director.update(beat(0.4), 1.25).events).toEqual([]);
    expect(director.update(beat(0.4), 1.26).events).toEqual(["sparks"]);
    expect(director.trackChanged(1.51)).toEqual(["hazeRoll"]);
  });

  it("drives dolly with the kick envelope and returns to idle drift in silence", () => {
    const director = new LiveDirector();
    const silentDirector = new LiveDirector();

    expect(director.update(beat(0.8), 0).pose.dolly).toBeCloseTo(0.8);
    for (let frame = 1; frame <= 10 * 60; frame++) {
      const now = frame / 60;
      const { pose, events } = director.update(silence, now);
      expect(events).toEqual([]);
      expect(pose.yawDeg).toBeCloseTo(silentDirector.update(silence, now).pose.yawDeg);
      expect(pose.dolly).toBeCloseTo(kickEnvelope(0, 0.8, now));
      if (frame === 10 * 60) expect(pose.dolly).toBeLessThan(0.05);
    }
  });

  it("widens the 14-second yaw swing from four to twelve degrees with energy", () => {
    const idle = new LiveDirector();
    const active = new LiveDirector();

    expect(idle.update(silence, 3.5).pose.yawDeg).toBeCloseTo(4);
    expect(idle.update(silence, 10.5).pose.yawDeg).toBeCloseTo(-4);
    expect(idle.update(silence, 14).pose.yawDeg).toBeCloseTo(0);
    expect(active.update({ ...silence, energy: 1 }, 3.5).pose.yawDeg).toBeCloseTo(12);
    expect(active.update({ ...silence, energy: 1 }, 10.5).pose.yawDeg).toBeCloseTo(-12);
  });

  it("keeps a static pose and suppresses all bursts with reduced motion", () => {
    const random = vi.fn(() => 0);
    const director = new LiveDirector({ reducedMotion: true, random });
    const rest = director.update(silence, 0).pose;
    const quiet = feedBass(director, 0, 6, 0.2);
    const loud = feedBass(director, 6, 1, 0.9);

    for (const frame of [...quiet, ...loud, director.update(beat(1), 7)]) {
      expect(frame).toEqual({ pose: rest, events: [] });
    }
    expect(director.trackChanged(8)).toEqual([]);
    expect(random).not.toHaveBeenCalled();
  });
});
