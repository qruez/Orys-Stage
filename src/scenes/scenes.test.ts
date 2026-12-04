import { describe, expect, it } from "vitest";
import { sceneById } from "./scenes";

describe("sceneById", () => {
  it("finds the crown scene", () => {
    const scene = sceneById("crown");
    expect(scene?.live?.figure).toBe("/scenes/crown/live/figure.webp");
    expect(scene?.packed).toBeUndefined();
    expect(scene?.editLyrics).toBe(true);
  });

  it("returns null for no scene or an unknown one", () => {
    expect(sceneById(null)).toBeNull();
    expect(sceneById(undefined)).toBeNull();
    expect(sceneById("nope")).toBeNull();
  });

  it("keeps every scene layout on screen", () => {
    const scene = sceneById("crown")!;
    for (const r of [scene.layout.vinyl, scene.layout.lyrics]) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(1);
      expect(r.y + r.h).toBeLessThanOrEqual(1);
    }
  });
});
