import { describe, expect, it } from "vitest";
import { FALLBACK_PALETTE, contrastRatio, extractPalette, mixRgb, stageColour } from "./palette";
import type { Rgb } from "./palette";

function pixels(...colors: [number, number, number, number][]): Uint8ClampedArray {
  const out: number[] = [];
  for (const [r, g, b, count] of colors) {
    for (let i = 0; i < count; i++) out.push(r, g, b, 255);
  }
  return new Uint8ClampedArray(out);
}

function toOklch(rgb: Rgb): [number, number, number] {
  const [r, g, b] = rgb.map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return [lightness, Math.hypot(a, y), (Math.atan2(y, a) * 180 / Math.PI + 360) % 360];
}

function hueDistance(a: number, b: number): number {
  const difference = Math.abs(a - b);
  return Math.min(difference, 360 - difference);
}

describe("extractPalette", () => {
  it("takes the accent from the dominant vivid colour", () => {
    const { accent } = extractPalette(pixels([200, 30, 30, 80], [20, 20, 20, 20]));
    expect(accent[0]).toBeGreaterThan(accent[1] + 60);
    expect(accent[0]).toBeGreaterThan(accent[2] + 60);
  });

  it("prefers the larger vivid area over a small brighter one", () => {
    const { accent } = extractPalette(pixels([30, 70, 200, 70], [230, 40, 40, 10], [10, 10, 10, 20]));
    expect(accent[2]).toBeGreaterThan(accent[0]);
  });

  it("falls back to the warm default for a grayscale cover", () => {
    expect(extractPalette(pixels([128, 128, 128, 50], [10, 10, 10, 50])).accent).toEqual(FALLBACK_PALETTE.accent);
  });

  it("has no stage colour for a grayscale cover", () => {
    expect(FALLBACK_PALETTE.stage).toBeNull();
    expect(extractPalette(pixels([128, 128, 128, 50], [10, 10, 10, 50])).stage).toBeNull();
  });

  it("takes the stage hue from a vivid red cover", () => {
    const { stage } = extractPalette(pixels([200, 30, 30, 100]));
    expect(stage).toBeTruthy();
    expect(hueDistance(toOklch(stage!)[2], toOklch([200, 30, 30])[2])).toBeLessThanOrEqual(20);
  });

  it("keeps the accent bright enough to glow", () => {
    const { accent } = extractPalette(pixels([60, 10, 10, 100]));
    expect(Math.max(...accent)).toBeGreaterThanOrEqual(170);
  });

  it("makes the deep tone dark", () => {
    const { deep } = extractPalette(pixels([200, 30, 30, 100]));
    expect(Math.max(...deep)).toBeLessThanOrEqual(60);
  });
});

describe("stageColour", () => {
  const colours: [string, Rgb][] = [
    ["pure red", [255, 0, 0]],
    ["neon green", [0, 255, 80]],
    ["pastel pink", [255, 200, 220]],
    ["brown", [120, 80, 40]],
    ["near-black blue", [5, 5, 30]],
  ];

  it.each(colours)("keeps %s in range and readable while preserving its hue", (_name, rgb) => {
    const stage = stageColour(rgb);
    const [lightness, chroma, hue] = toOklch(stage);
    expect(lightness).toBeGreaterThanOrEqual(0.24);
    expect(lightness).toBeLessThanOrEqual(0.38);
    expect(chroma).toBeGreaterThanOrEqual(0.05);
    expect(chroma).toBeLessThanOrEqual(0.15);
    expect(contrastRatio(stage, [255, 248, 238])).toBeGreaterThanOrEqual(4.5);

    const [, originalChroma, originalHue] = toOklch(rgb);
    if (originalChroma > 0.02) {
      expect(hueDistance(hue, originalHue)).toBeLessThanOrEqual(20);
    }
  });
});

describe("mixRgb", () => {
  const red: Rgb = [255, 0, 0];
  const blue: Rgb = [0, 0, 255];

  it("returns the endpoints at and beyond the blend limits", () => {
    expect(mixRgb(red, blue, -1)).toEqual(red);
    expect(mixRgb(red, blue, 0)).toEqual(red);
    expect(mixRgb(red, blue, 1)).toEqual(blue);
    expect(mixRgb(red, blue, 2)).toEqual(blue);
  });

  it("averages the OKLab components at the midpoint", () => {
    const mixed = mixRgb(red, blue, 0.5);
    expect(mixed).not.toEqual(red);
    expect(mixed).not.toEqual(blue);
    const [lightness, chroma, hue] = toOklch(mixed);
    const [redLightness, redChroma, redHue] = toOklch(red);
    const [blueLightness, blueChroma, blueHue] = toOklch(blue);
    const a = (c: number, h: number) => c * Math.cos(h * Math.PI / 180);
    const b = (c: number, h: number) => c * Math.sin(h * Math.PI / 180);
    expect(lightness).toBeCloseTo((redLightness + blueLightness) / 2, 3);
    expect(a(chroma, hue)).toBeCloseTo((a(redChroma, redHue) + a(blueChroma, blueHue)) / 2, 3);
    expect(b(chroma, hue)).toBeCloseTo((b(redChroma, redHue) + b(blueChroma, blueHue)) / 2, 3);
  });
});

describe("contrastRatio", () => {
  it("uses linear-light luminance and gives the same ratio in both orders", () => {
    const grey: Rgb = [128, 128, 128];
    const white: Rgb = [255, 255, 255];
    expect(contrastRatio(grey, white)).toBeCloseTo(3.9494, 4);
    expect(contrastRatio(white, grey)).toBeCloseTo(3.9494, 4);
    expect(contrastRatio(grey, grey)).toBe(1);
  });
});
