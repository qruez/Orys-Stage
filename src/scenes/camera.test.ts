import { describe, expect, it } from "vitest";
import { CAMERA_CAPS, KICK_DECAY_S, cameraPose, kickEnvelope, type AudioFeatures } from "./camera";

const silent: AudioFeatures = { bass: 0, mid: 0, high: 0, energy: 0, beat: false, beatStrength: 0 };
const loud: AudioFeatures = { bass: 1, mid: 1, high: 1, energy: 1, beat: true, beatStrength: 1 };

describe("cameraPose", () => {
  it("rests when the music is silent", () => {
    expect(cameraPose(silent, 3.7)).toEqual({ zoom: 1, rotY: 0, rotX: 0, shakeX: 0, shakeY: 0 });
  });

  it("zooms in with the bass, harder for real low end", () => {
    const at = (bass: number) => cameraPose({ ...silent, bass }, 0).zoom - 1;
    expect(at(1)).toBeGreaterThan(0);
    expect(at(0.5) / at(1)).toBeLessThan(0.5);
  });

  it("bass plus a full kick reaches the zoom cap", () => {
    expect(cameraPose({ ...silent, bass: 1 }, 0, 1).zoom).toBeCloseTo(1 + CAMERA_CAPS.zoom);
  });

  it("kicks in and upward", () => {
    const pose = cameraPose(silent, 0, 1);
    expect(pose.shakeY).toBeLessThan(0);
    expect(pose.zoom).toBeGreaterThan(1);
  });

  it("never exceeds the motion caps, whatever the input", () => {
    for (let t = 0; t < 60; t += 0.37) {
      const pose = cameraPose({ ...loud, bass: 5, energy: 9, beatStrength: 4 }, t, 7);
      expect(pose.zoom).toBeLessThanOrEqual(1 + CAMERA_CAPS.zoom + 1e-9);
      expect(Math.abs(pose.rotY)).toBeLessThanOrEqual(CAMERA_CAPS.rotate + 1e-9);
      expect(Math.abs(pose.rotX)).toBeLessThanOrEqual(CAMERA_CAPS.rotate + 1e-9);
      expect(Math.abs(pose.shakeX)).toBeLessThanOrEqual(CAMERA_CAPS.shake + 1e-9);
      expect(Math.abs(pose.shakeY)).toBeLessThanOrEqual(CAMERA_CAPS.shake + 1e-9);
    }
  });
});

describe("kickEnvelope", () => {
  it("is silent before any beat", () => {
    expect(kickEnvelope(null, 1, 5)).toBe(0);
  });

  it("hits full strength on the beat and decays fast", () => {
    expect(kickEnvelope(2, 0.8, 2)).toBeCloseTo(0.8);
    expect(kickEnvelope(2, 1, 2 + KICK_DECAY_S)).toBeCloseTo(Math.exp(-1));
    expect(kickEnvelope(2, 1, 2.6)).toBeLessThan(0.02);
  });

  it("clamps the strength", () => {
    expect(kickEnvelope(0, 4, 0)).toBe(1);
  });
});
