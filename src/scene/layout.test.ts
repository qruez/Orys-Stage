import { describe, expect, it } from "vitest";
import { applyLayout, clampRect, rectToStyle, resolveBoxes } from "./layout";

describe("wallpaper layout", () => {
  const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };

  it("formats fractional rectangles as percentages", () => {
    expect(rectToStyle(rect)).toEqual({
      left: "10%", top: "20%", width: "30%", height: "40%",
    });
    expect(rectToStyle({ ...rect, x: 0.1 + 0.2 }).left).toBe("30%");
  });

  it("positions both boxes and keeps the vinyl square", () => {
    const vinyl = document.createElement("div");
    const lyrics = document.createElement("div");
    applyLayout({ vinyl: rect, lyrics: { x: 0.25, y: 0.6, w: 0.45, h: 0.12 } }, { vinyl, lyrics });

    expect(vinyl.style.left).toBe("10%");
    expect(vinyl.style.top).toBe("20%");
    expect(vinyl.style.width).toBe("30%");
    expect(vinyl.style.height).toBe("auto");
    expect(vinyl.style.aspectRatio).toMatch(/^(1|1 \/ 1)$/);
    expect(lyrics.style.left).toBe("25%");
    expect(lyrics.style.top).toBe("60%");
    expect(lyrics.style.width).toBe("45%");
    expect(lyrics.style.height).toBe("12%");
  });
});

describe("clampRect", () => {
  it("keeps a rect dragged past the right edge inside the screen", () => {
    const r = clampRect({ x: 0.9, y: 0.1, w: 0.3, h: 0.2 }, { min: 0.05 });
    expect(r.x + r.w).toBeLessThanOrEqual(1);
    expect(r.w).toBeCloseTo(0.3);
  });

  it("keeps a rect dragged past the top-left corner inside the screen", () => {
    const r = clampRect({ x: -0.2, y: -0.1, w: 0.3, h: 0.2 }, { min: 0.05 });
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
  });

  it("grows a rect below the minimum size", () => {
    const r = clampRect({ x: 0.5, y: 0.5, w: 0.01, h: 0.001 }, { min: 0.05 });
    expect(r.w).toBe(0.05);
    expect(r.h).toBe(0.05);
  });

  it("keeps the vinyl square in pixels on a 16:9 screen", () => {
    const r = clampRect({ x: 0.1, y: 0.1, w: 0.18, h: 0.5 }, { min: 0.05, square: true, aspect: 16 / 9 });
    expect(Math.abs(r.w * 16 - r.h * 9)).toBeLessThan(1e-9);
  });

  it("never lets a square rect grow taller than the screen", () => {
    const r = clampRect({ x: 0, y: 0, w: 0.9, h: 0.9 }, { min: 0.05, square: true, aspect: 16 / 9 });
    expect(r.h).toBeLessThanOrEqual(1);
    expect(Math.abs(r.w * 16 - r.h * 9)).toBeLessThan(1e-9);
  });
});

describe("resolveBoxes", () => {
  const r = (x: number) => ({ x, y: 0, w: 0.1, h: 0.1 });
  const cfg = { background: null, vinyl: r(0.1), lyrics: r(0.1), autostart: false };
  const scene = { id: "crown", layout: { vinyl: r(0.2), lyrics: r(0.2) } };

  it("uses the plain boxes without a scene", () => {
    expect(resolveBoxes(cfg, null).vinyl.x).toBe(0.1);
  });

  it("uses the scene's layout until the editor saves one for it", () => {
    expect(resolveBoxes(cfg, scene).vinyl.x).toBe(0.2);
    const edited = { ...cfg, scene_layouts: { crown: { vinyl: r(0.3), lyrics: r(0.3) } } };
    expect(resolveBoxes(edited, scene).vinyl.x).toBe(0.3);
    expect(resolveBoxes(edited, { ...scene, id: "faded" }).vinyl.x).toBe(0.2);
  });
});
