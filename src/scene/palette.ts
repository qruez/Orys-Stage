/** Atmosphere colours taken from the album cover. */
export type Rgb = [number, number, number];

export interface Palette {
  /** Bright, saturated light colour (glows, rim light, chorus). */
  accent: Rgb;
  /** Very dark tone of the same family (shadows, vignette tint). */
  deep: Rgb;
  /** Mid-dark backdrop colour when the cover has a vivid hue. */
  stage: Rgb | null;
}

/** Warm amber, used for grayscale covers and while nothing plays. */
export const FALLBACK_PALETTE: Palette = { accent: [244, 176, 92], deep: [22, 16, 12], stage: null };

type Oklab = [lightness: number, a: number, b: number];

function srgbToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(channel: number): number {
  const linear = Math.min(1, Math.max(0, channel));
  const srgb = linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  return 255 * srgb;
}

// Direct linear-sRGB matrices from https://bottosson.github.io/posts/oklab/.
function rgbToOklab(rgb: Rgb): Oklab {
  const [r, g, b] = rgb.map(srgbToLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function oklabToLinearRgb([lightness, a, b]: Oklab): Rgb {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

function encodeRgb([r, g, b]: Rgb): Rgb {
  return [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b)];
}

/** Re-lights the cover hue into a mid-dark stage colour. */
export function stageColour(hueRgb: Rgb): Rgb {
  const [, a, b] = rgbToOklab(hueRgb);
  const hue = Math.atan2(b, a);
  const hueA = Math.cos(hue);
  const hueB = Math.sin(hue);
  const lightness = 0.34;
  // Leave room for conversion roundoff at the chroma bounds.
  const margin = 1e-6;
  let low = 0.05 + margin;
  let high = Math.min(0.15 - margin, Math.max(low, Math.hypot(a, b)));
  const atChroma = (chroma: number) => oklabToLinearRgb([lightness, chroma * hueA, chroma * hueB]);
  const inGamut = (rgb: Rgb) => rgb.every((channel) => channel >= 0 && channel <= 1);

  const target = atChroma(high);
  if (inGamut(target)) return encodeRgb(target);

  // Reduce chroma at constant hue and lightness to fit sRGB.
  for (let i = 0; i < 12; i++) {
    const chroma = (low + high) / 2;
    if (inGamut(atChroma(chroma))) low = chroma;
    else high = chroma;
  }
  return encodeRgb(atChroma(low));
}

/** Interpolates between two sRGB colours in OKLab. */
export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  if (t <= 0) return [...a];
  if (t >= 1) return [...b];

  const [startL, startA, startB] = rgbToOklab(a);
  const [endL, endA, endB] = rgbToOklab(b);
  return encodeRgb(oklabToLinearRgb([
    startL + (endL - startL) * t,
    startA + (endA - startA) * t,
    startB + (endB - startB) * t,
  ]));
}

function relativeLuminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(srgbToLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Returns the WCAG contrast ratio between two sRGB colours. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const channel = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
}

const HUE_BINS = 18;

/**
 * Picks the hue that covers the most vivid area of the cover (not the single
 * brightest pixel), then re-lights it so it reads as light on a dark desktop.
 * `rgba` is raw canvas pixel data (4 bytes per pixel).
 */
export function extractPalette(rgba: Uint8ClampedArray): Palette {
  const weight = new Float64Array(HUE_BINS);
  const sums = Array.from({ length: HUE_BINS }, () => [0, 0, 0]);

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const rgb: Rgb = [rgba[i], rgba[i + 1], rgba[i + 2]];
    const [h, s, l] = rgbToHsl(rgb);
    if (s < 0.25 || l < 0.12 || l > 0.9) continue;
    const bin = Math.min(HUE_BINS - 1, Math.floor(h * HUE_BINS));
    const w = s * (1 - Math.abs(l - 0.5));
    weight[bin] += w;
    sums[bin][0] += rgb[0] * w;
    sums[bin][1] += rgb[1] * w;
    sums[bin][2] += rgb[2] * w;
  }

  let best = -1;
  for (let i = 0; i < HUE_BINS; i++) if (weight[i] > 0 && (best < 0 || weight[i] > weight[best])) best = i;
  if (best < 0) return FALLBACK_PALETTE;

  const mean: Rgb = [sums[best][0] / weight[best], sums[best][1] / weight[best], sums[best][2] / weight[best]];
  const [h, s] = rgbToHsl(mean);
  return {
    accent: hslToRgb(h, Math.max(s, 0.55), 0.62),
    deep: hslToRgb(h, Math.min(s, 0.6), 0.09),
    stage: stageColour(mean),
  };
}

export const rgbCss = ([r, g, b]: Rgb) => `rgb(${r} ${g} ${b})`;

/** Samples a cover image at 32x32 and extracts its palette. */
export async function paletteFromImage(url: string): Promise<Palette> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = url;
  await image.decode();
  const canvas = new OffscreenCanvas(32, 32);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, 32, 32);
  return extractPalette(context.getImageData(0, 0, 32, 32).data);
}
