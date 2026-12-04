import { describe, expect, it } from "vitest";
import { coverScale } from "./layout";

describe("coverScale", () => {
  it("matches the frustum width at rest in landscape and portrait", () => {
    for (const aspect of [16 / 9, 9 / 16]) {
      const frustumWidth = 2 * 30 * Math.tan((35 * Math.PI) / 360) * aspect;
      expect(coverScale(30, 35, aspect, 0, 0)).toBeCloseTo(frustumWidth, 6);
    }
  });

  it("grows with the yaw limit and card depth", () => {
    const atRest = coverScale(30, 35, 16 / 9, 0, 0);
    const atYaw = coverScale(30, 35, 16 / 9, 12, 0);

    expect(atYaw).toBeGreaterThan(atRest);
    expect(coverScale(40, 35, 16 / 9, 12, 0)).toBeGreaterThan(atYaw);
  });

  it("covers the far frustum edge with yaw and dolly travel", () => {
    const fov = (35 * Math.PI) / 180;
    const yaw = (12 * Math.PI) / 180;
    const horizontalSlope = Math.tan(fov / 2) * (16 / 9);
    const farEdge = 2 * (30 + 2) * Math.tan(Math.atan(horizontalSlope) + yaw);

    expect(coverScale(30, 35, 16 / 9, 12, 2)).toBeCloseTo(farEdge, 6);
  });
});
