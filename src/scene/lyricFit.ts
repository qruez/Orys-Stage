import type { MotionStyle } from "./motionStyle";

interface Size { w: number; h: number }

// Minimums refer to the main sung text in CSS pixels. Padding is per side.
export const LYRIC_FIT = {
  instagram: { min: 22, max: 208, x: 0.045, y: 0.07 },
  cinematic: { min: 22, max: 224, x: 0.045, y: 0.08 },
  hard: { min: 24, max: 240, x: 0.06, y: 0.09 },
  constellation: { min: 19, max: 144, x: 0.035, y: 0.055 },
  poster: { min: 24, max: 240, x: 0.035, y: 0.055 },
  metro: { min: 20, max: 144, x: 0.06, y: 0.08 },
  drift: { min: 22, max: 200, x: 0.065, y: 0.055 },
  focus: { min: 22, max: 208, x: 0.05, y: 0.065 },
  reel: { min: 22, max: 200, x: 0.05, y: 0.06 },
} satisfies Record<MotionStyle, { min: number; max: number; x: number; y: number }>;

export interface FontFit {
  size: number;
  readable: boolean;
}

interface FitOptions {
  multiplier?: number;
  /** Measure painted content at a candidate font size, without animation transforms. */
  measure: (fontSize: number, room: Size) => Size;
  /** Content metrics are relative to font size and the layout does not wrap. */
  proportional?: boolean;
}

/** Search the measured layout with its style's safe padding. Return the largest available
 * size below the readable minimum if the chosen box physically cannot contain that minimum. */
export function fitFontSize(rect: Size, style: MotionStyle, options: FitOptions): FontFit {
  if (rect.w <= 0 || rect.h <= 0) return { size: 0, readable: false };
  const spec = LYRIC_FIT[style];
  const room = { w: rect.w - 2 * Math.min(40, rect.w * spec.x), h: rect.h - 2 * Math.min(32, rect.h * spec.y) };
  let ceiling: number;
  if (options.proportional) {
    const reference = 64;
    const { w, h } = options.measure(reference, room);
    ceiling = Math.min(spec.max, reference * room.w / (w || 1), reference * room.h / (h || 1));
  } else {
    const fits = (size: number) => {
      const measured = options.measure(size, room);
      return measured.w <= room.w && measured.h <= room.h;
    };
    let low = 0;
    let high: number = spec.max;
    if (fits(high)) low = high;
    while (high - low > 0.25) {
      const probe = (low + high) / 2;
      if (fits(probe)) low = probe;
      else high = probe;
    }
    ceiling = low;
  }
  const requested = options.multiplier ?? 1;
  const multiplier = Number.isFinite(requested) ? Math.min(1.6, Math.max(0.6, requested)) : 1;
  const smallest = Math.min(ceiling, Math.max(spec.min, ceiling * 0.54));
  // Keep the usual 90% fit at 100%, while leaving the whole slider usable near the readable floor.
  const normal = smallest + (ceiling - smallest) * ((0.9 - 0.54) / (1 - 0.54));
  const size = multiplier <= 1
    ? smallest + (normal - smallest) * ((multiplier - 0.6) / (1 - 0.6))
    : ceiling - (ceiling - normal) * ((1.6 - multiplier) / (1.6 - 1));
  return { size, readable: ceiling >= spec.min };
}

export function measureElement(element: HTMLElement): Size {
  return { w: element.offsetWidth, h: element.offsetHeight };
}

/** The DOM adapter shared by playback and the editor. The solver itself has no DOM dependency. */
export function fitLyricElement(
  element: HTMLElement, style: MotionStyle, multiplier: number,
  measure: FitOptions["measure"], proportional = false, applySize = (size: number) => {
    element.style.fontSize = `${size}px`;
  },
): FontFit {
  const box = element.closest<HTMLElement>(".lyrics");
  const w = box?.clientWidth ?? 0;
  const h = box?.clientHeight ?? 0;
  if (!w || !h) return { size: 0, readable: false };
  const result = fitFontSize({ w, h }, style, {
    multiplier, proportional, measure: (size, room) => {
      applySize(size);
      return measure(size, room);
    },
  });
  applySize(result.size);
  return result;
}
