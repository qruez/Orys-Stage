import { describe, expect, it } from "vitest";
import { fitFontSize, LYRIC_FIT } from "./lyricFit";
import { MOTION_STYLES } from "./motionStyle";

const measure = (size: number) => ({ w: size * 5, h: size * 1.1 });

describe("measured lyric fit", () => {
  it.each(MOTION_STYLES)("sizes %s using both dimensions and its own readable minimum", (style) => {
    const tiny = fitFontSize({ w: 18, h: 7 }, style, { measure, proportional: true });
    const wide = fitFontSize({ w: 800, h: 90 }, style, { measure, proportional: true });
    const tall = fitFontSize({ w: 65, h: 800 }, style, { measure, proportional: true });
    const large = fitFontSize({ w: 4000, h: 4000 }, style, { multiplier: 1.6, measure, proportional: true });
    expect(tiny.readable).toBe(false);
    expect(measure(tiny.size).w).toBeLessThan(18);
    expect(measure(tiny.size).h).toBeLessThan(7);
    expect(tall.readable).toBe(false);
    expect(measure(tall.size).w).toBeLessThan(65);
    expect(wide.readable).toBe(true);
    expect(wide.size).toBeGreaterThanOrEqual(LYRIC_FIT[style].min);
    expect(measure(wide.size).h).toBeLessThan(90);
    expect(large.size).toBe(LYRIC_FIT[style].max);
  });

  it("adapts to measured widths, wrapping, and the requested multiplier", () => {
    const box = { w: 280, h: 160 };
    const wrapped = (size: number, room: { w: number }) => {
      const width = size * 14;
      return { w: Math.min(width, room.w), h: Math.ceil(width / room.w) * size * 1.12 };
    };
    const oneRow = fitFontSize(box, "focus", { measure: (size) => ({ w: size * 14, h: size * 1.12 }), proportional: true });
    const auto = fitFontSize(box, "focus", { measure: wrapped });
    const smaller = fitFontSize(box, "focus", { measure: wrapped, multiplier: 0.6 });
    const larger = fitFontSize(box, "focus", { measure: wrapped, multiplier: 1.6 });
    expect(auto.size).toBeGreaterThan(oneRow.size * 2);
    expect(smaller.size).toBeLessThan(auto.size);
    expect(smaller.readable).toBe(true);
    expect(larger.size).toBeGreaterThan(auto.size);
    const spec = LYRIC_FIT.focus;
    expect(wrapped(larger.size, { w: box.w * (1 - spec.x * 2) }).h).toBeLessThanOrEqual(box.h * (1 - spec.y * 2));
  });

  it("holds a readable floor when the box can fit it and skips zero-size boxes", () => {
    const style = "hard";
    const minimum = LYRIC_FIT[style].min;
    expect(fitFontSize({ w: 180, h: 40 }, style, { measure, multiplier: 0.6, proportional: true }))
      .toEqual({ size: minimum, readable: true });
    expect(fitFontSize({ w: 0, h: 200 }, style, { measure })).toEqual({ size: 0, readable: false });
  });

  it.each([false, true])("grows through the full slider range with proportional=%s", (proportional) => {
    const fit = (multiplier: number) => fitFontSize({ w: 300, h: 180 }, "focus", { measure, proportional, multiplier }).size;
    expect(fit(0.6)).toBeLessThan(fit(1));
    expect(fit(1.1)).toBeLessThan(fit(1.3));
    expect(fit(1.3)).toBeLessThan(fit(1.6));
    expect(fit(2)).toBe(fit(1.6));
    const spec = LYRIC_FIT.focus;
    expect(measure(fit(1.6)).w).toBeLessThanOrEqual(300 * (1 - 2 * spec.x));
    expect(fit(1)).toBeCloseTo(fit(1.6) * 0.9);
  });
});
