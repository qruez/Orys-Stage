import type { AudioFeatures } from "../scenes/camera";
import { clampEdgeLight, DEFAULT_EDGE_LIGHT, type EdgeLightSettings } from "./edgeLightSettings";

/**
 * Orbit light: a long line of light that circles the rim of the screen.
 *
 * A very thin, dim hairline always sits on the rim. On top of it one long light goes round
 * (clockwise) at a speed that follows the song's tempo and bass, with a push on every beat. The
 * body of the light is described by two spectra over its length (head to tail): one for how
 * wide it is, one for how bright or dark its tone is. A spectrum is a blend of a few curves
 * (bright head, bright tail, bright middle, bright ends, a moving spot), and which curves are
 * strong follows the music. The weights glide, so when the song asks for the reverse of what
 * is showing, the head fades while the tail brightens at the same moment. Thin points turn white
 * on highs and hits; a hit also spreads the light from the edge, and the screen inside the
 * light darkens in calm parts and warms with a burst.
 *
 * `FlowEngine` is the maths with no DOM. `EdgeGlow` hands its numbers to a fragment shader that
 * paints, for every pixel, how far it is from each edge, so the light stays liquid: there are no
 * polygons whose hard edges could show as steps. Reduced motion gets only the still hairline.
 */

/** How many samples the rim is cut into. */
export const SAMPLES = 200;
/** The width value never goes past this, however loud the song. */
export const LEVEL_MAX = 1.25;
/** Spectrum curves: how many, and the order the weights are kept in. */
export const CURVES = 5;
const MAX_SPARKLES = 14;
export const BURST_GAP = 0.34;
export const INNER_DELTA_CAP = 0.09;
const DIM_ALPHA = 0.55;
const WASH_ALPHA = 0.28;
const MAX_INNER_RATE = INNER_DELTA_CAP / 0.3;
const BURST_ATTACK = 0.06;
const BURST_HOLD = 0.04;
const AUDIO_TIMEOUT = 0.25;
const BEAT_FLOOR = 0.28;
const MAX_REACH = 0.22;

export interface Sparkle {
  /** Place on the body, 0 = tail, 1 = head. */
  s: number;
  age: number;
  life: number;
}

export interface FlowFrame {
  /** Width of the light at each sample (0 = nothing but the hairline), up to LEVEL_MAX. */
  width: Float32Array;
  /** Tone at each sample: 0 deep, 0.5 the colour itself, 1 pale. */
  shade: Float32Array;
  /** White points, 0..1. */
  sparkle: Float32Array;
  /** 0..1: how far the base colour has leaned from the cover's accent toward its turned hue. */
  tone: number;
  /** Spread from the edge on a hit, 0..1. */
  burst: number;
  /** How dark the inside of the screen is, 0..1. */
  dim: number;
  /** How much the inside is warmed by the light, 0..1. */
  wash: number;
}

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Moves `current` toward `target`: quickly when rising, slowly when falling. */
export function follow(current: number, target: number, dt: number, rise = 0.05, fall = 0.35): number {
  const tau = target > current ? rise : fall;
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

/** Shortest distance between two places on the (closed) rim. */
export function ringDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 1;
  return d > 0.5 ? 1 - d : d;
}

/**
 * The spectrum curves over the body (s: 0 tail .. 1 head), all 0..1:
 * 0 bright head, 1 bright tail, 2 bright middle, 3 bright ends, 4 one spot at `spot`.
 */
export function curves(s: number, spot: number, values: number[] = new Array<number>(CURVES)): number[] {
  values[0] = s;
  values[1] = 1 - s;
  values[2] = Math.exp(-(((s - 0.5) / 0.2) ** 2));
  values[3] = Math.exp(-((Math.min(s, 1 - s) / 0.16) ** 2));
  values[4] = Math.exp(-(((s - spot) / 0.11) ** 2));
  return values;
}

/** A spectrum's value at `s`: the weighted blend of the curves, kept within 0..1. */
export function blend(weights: readonly number[], s: number, spot: number): number {
  return blendCurves(weights, curves(s, spot));
}

function blendCurves(weights: readonly number[], values: readonly number[]): number {
  let sum = 0;
  let total = 0;
  for (let k = 0; k < CURVES; k++) {
    sum += weights[k] * values[k];
    total += weights[k];
  }
  // Dividing by at least 0.8 keeps a lone weak curve from being stretched up to full strength.
  return clamp(sum / Math.max(total, 0.8));
}

/** A level of one everywhere is not wanted: reduced motion and idle show the hairline alone. */
export function stillFrame(): FlowFrame {
  return {
    width: new Float32Array(SAMPLES),
    shade: new Float32Array(SAMPLES).fill(0.5),
    sparkle: new Float32Array(SAMPLES),
    tone: 0,
    burst: 0,
    dim: 0,
    wash: 0,
  };
}

/** Estimated tempo from the gaps between beats (seconds, newest last); null if too few. */
export function tempoFromBeats(times: readonly number[]): number | null {
  const gaps: number[] = [];
  return measureTempo(times, gaps);
}

function measureTempo(times: readonly number[], gaps: number[]): number | null {
  gaps.length = 0;
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    if (gap < 0.25 || gap > 1.5) continue;
    let insert = gaps.length;
    while (insert > 0 && gaps[insert - 1] > gap) {
      gaps[insert] = gaps[insert - 1];
      insert--;
    }
    gaps[insert] = gap;
  }
  if (gaps.length < 3) return null;
  const median = gaps[Math.floor(gaps.length / 2)];
  return clamp(60 / median, 60, 180);
}

export class FlowEngine {
  head = 0;
  speed = 0.06;
  length = 0.3;
  tempo = 100;
  private settings: Readonly<EdgeLightSettings> = DEFAULT_EDGE_LIGHT;
  private speedVelocity = 0;
  private bassInput = 0;
  private midInput = 0;
  private highInput = 0;
  private energyInput = 0;
  private bass = 0;
  private mid = 0;
  private high = 0;
  private lastFeed = -Infinity;
  private readonly beatTimes: number[] = [];
  private readonly beatGaps: number[] = [];
  private beatIndex = -1;
  private steadyTempo = false;
  private lock = 0;
  private lastBeat = -Infinity;
  private push = 0;
  private burst = 0;
  private pendingBurst = 0;
  private lastFlash = -Infinity;
  private burstStart = -Infinity;
  private burstFrom = 0;
  private burstPeak = 0;
  private baseline = 0;
  private surge = 0;
  private energy = 0;
  private quietFor = 0;
  private anticipationUntil = -Infinity;
  private inhale = 0;
  private release = 0;
  private dim = 0.3;
  private tone = 0;
  private widthWeights = new Array<number>(CURVES).fill(0.2);
  private shadeWeights = new Array<number>(CURVES).fill(0.2);
  private spot = 0.5;
  private spotAim = 0.5;
  private readonly sparkles: Sparkle[] = Array.from({ length: MAX_SPARKLES }, () => ({ s: 0, age: 0, life: 0 }));
  private nextSparkle = 0;
  private spawn = 0;
  private readonly widthAim = new Array<number>(CURVES);
  private readonly shadeAim = new Array<number>(CURVES);
  private readonly curveValues = new Array<number>(CURVES);
  private readonly output = stillFrame();

  constructor(private readonly random: () => number = Math.random) {}

  configure(settings: Readonly<EdgeLightSettings>): void {
    this.settings = clampEdgeLight(settings);
  }

  hasRecentBeat(now: number): boolean {
    return now - this.lastBeat < 2;
  }

  resetAudio(): void {
    this.lastFeed = this.lastBeat = -Infinity;
    this.beatTimes.length = 0;
    this.beatIndex = -1;
    this.steadyTempo = false;
    this.lock = 0;
    this.tempo = 100;
    this.bassInput = this.midInput = this.highInput = this.energyInput = 0;
    this.bass = this.mid = this.high = 0;
    this.baseline = this.energy = this.surge = this.push = this.pendingBurst = this.spawn = 0;
    this.quietFor = this.inhale = this.release = 0;
    this.anticipationUntil = -Infinity;
  }

  clearTransient(): void {
    this.resetAudio();
    this.speed = this.speedVelocity = 0;
    this.dim = 0.3;
    this.tone = 0;
    this.spotAim = this.spot;
    this.burst = this.burstPeak = this.output.dim = this.output.wash = 0;
    for (const point of this.sparkles) point.life = 0;
    // Keep lastFlash across suspension so a resume cannot bypass the limiter.
  }

  /** One `audio-frame`; `now` in seconds. */
  feed(features: AudioFeatures, now: number): void {
    this.lastFeed = now;
    this.bassInput = unitFeature(features.bass);
    this.midInput = unitFeature(features.mid);
    this.highInput = unitFeature(features.high);
    this.energyInput = unitFeature(features.energy);
    if (!features.beat || now - this.lastBeat < 0.2 - 1e-9) return;
    if (now - this.lastBeat > 2) {
      this.beatTimes.length = 0;
      this.beatIndex = -1;
    }
    this.lastBeat = now;
    this.beatIndex++;
    this.beatTimes.push(now);
    if (this.beatTimes.length > 10) this.beatTimes.shift();
    const tempo = measureTempo(this.beatTimes, this.beatGaps);
    this.steadyTempo = false;
    if (tempo !== null) {
      this.tempo += (tempo - this.tempo) * 0.35;
      const median = this.beatGaps[Math.floor(this.beatGaps.length / 2)];
      let steadyGaps = 0;
      for (const gap of this.beatGaps) {
        if (Math.abs(gap - median) <= median * 0.12) steadyGaps++;
      }
      this.steadyTempo = steadyGaps >= 6 && steadyGaps >= (this.beatTimes.length - 1) * 0.75;
    }
    const raw = unitFeature(features.beatStrength);
    if (raw < BEAT_FLOOR) return;
    const strength = clamp(raw * this.settings.reactivity);
    this.push = Math.min(0.35, this.push + 0.2 * strength);
    this.pendingBurst = Math.max(this.pendingBurst, strength);
  }

  /** The tone the body has at `s` (0 tail .. 1 head) right now. */
  shadeOf(s: number): number {
    return 0.06 + 0.88 * blendCurves(this.shadeWeights, curves(s, this.spot, this.curveValues));
  }

  private addSparkles(count: number): void {
    for (let i = 0; i < count; i++) {
      const point = this.sparkles[this.nextSparkle];
      point.s = this.random();
      point.age = 0;
      point.life = 0.4 + this.random() * 0.25;
      this.nextSparkle = (this.nextSparkle + 1) % MAX_SPARKLES;
    }
  }

  private limitFlash(request: number, wantsPoint: boolean, now: number): boolean {
    request = clamp(request);
    const previous = this.burst;
    const age = now - this.burstStart;
    this.burst = age < BURST_ATTACK
      ? this.burstFrom + (this.burstPeak - this.burstFrom) * smoothstep(0, BURST_ATTACK, age)
      : this.burstPeak * Math.exp(-Math.max(0, age - BURST_ATTACK - BURST_HOLD) / 0.3);
    const hit = request > previous;
    if ((!hit && !wantsPoint) || now - this.lastFlash < BURST_GAP) return false;
    this.lastFlash = now;
    if (hit) {
      // Start on the displayed frame, including on a 30 fps or irregular display.
      const lead = 1 / 120;
      this.burstStart = now - lead;
      this.burstFrom = previous;
      this.burstPeak = request;
      this.burst = previous + (request - previous) * smoothstep(0, BURST_ATTACK, lead);
    }
    return true;
  }

  private limitInside(dim: number, wash: number, dt: number): void {
    const dimDelta = dim - this.output.dim;
    const washDelta = Math.min(0.35, wash) - this.output.wash;
    // Bound the sum of both overlay alpha changes over any 300 ms of engine time.
    const change = Math.abs(dimDelta) * DIM_ALPHA + Math.abs(washDelta) * WASH_ALPHA;
    const mix = change === 0 ? 1 : Math.min(1, MAX_INNER_RATE * dt / change);
    this.output.dim += dimDelta * mix;
    this.output.wash += washDelta * mix;
  }

  /** The returned frame and its sample buffers are reused on the next step. */
  step(dt: number, now: number, running = true): FlowFrame {
    const { settings } = this;
    const inertia = settings.smoothness;
    const fresh = running && now - this.lastFeed <= AUDIO_TIMEOUT;
    const bandRise = 0.06 * inertia;
    const bandFall = 0.25 * inertia;
    const gain = fresh ? settings.reactivity : 0;
    const bass = this.bass = follow(this.bass, clamp(this.bassInput * gain), dt, bandRise, bandFall);
    const mid = this.mid = follow(this.mid, clamp(this.midInput * gain), dt, bandRise, bandFall);
    const high = this.high = follow(this.high, clamp(this.highInput * gain), dt, bandRise, bandFall);
    const energy = clamp(this.energyInput * gain);
    this.energy = follow(this.energy, energy, dt, 0.2 * inertia, 0.6 * inertia);
    this.baseline = follow(this.baseline, energy, dt, 6, 6);
    this.surge = follow(this.surge, clamp((energy - this.baseline) * 3), dt, 0.15 * inertia, 0.8 * inertia);
    this.push *= Math.exp(-dt / (0.4 * inertia));
    const strength = fresh ? this.pendingBurst : 0;
    // Arm only after an observed breakdown. Missing audio cannot arm a drop.
    if (fresh && this.baseline > 0.12 && energy < this.baseline * 0.65) {
      if (this.quietFor < 1.5 && this.quietFor + dt >= 1.5) this.anticipationUntil = now + 8;
      this.quietFor += dt;
    } else {
      this.quietFor = 0;
    }
    const anticipating = fresh && now < this.anticipationUntil;
    const drop = anticipating && strength > 0.65 && energy > this.baseline + 0.18 && this.surge > 0.3;
    if (drop || !fresh) this.anticipationUntil = -Infinity;
    this.inhale = follow(this.inhale, anticipating && !drop ? 1 : 0, dt, 0.6 * inertia, 0.45 * inertia);
    this.release = drop ? 1 : this.release * Math.exp(-dt / 0.55);

    this.spawn = Math.min(1, this.spawn + dt * high * 4);
    const request = (drop ? Math.max(strength, 0.95) : strength) * settings.burst;
    this.pendingBurst = 0;
    const wantsPoint = fresh && !anticipating && this.inhale < 0.1
      && request === 0 && this.spawn >= 1 && now - this.lastBeat > 0.65;
    if (this.limitFlash(request, wantsPoint, now)) {
      this.spawn = 0;
      this.spotAim = (this.spotAim + 0.37 + 0.2 * request) % 1;
      this.addSparkles(request > 0 ? 2 + Math.round(3 * request) : 1);
    }

    // A steady beat train supplies a four-beat bar clock. The first beat sets its origin.
    const confident = running && settings.tempoLock && this.steadyTempo && this.hasRecentBeat(now);
    this.lock = follow(this.lock, confident ? 1 : 0, dt, 0.8, 2);
    const beatsPerLap = 4 * settings.lapBars;
    const lapSpeed = this.tempo / (60 * beatsPerLap);
    const beatPhase = (this.beatIndex % beatsPerLap) / beatsPerLap + Math.max(0, now - this.lastBeat) * lapSpeed;
    const error = beatPhase - this.head;
    const phaseCorrection = Number.isFinite(error) ? clamp((error - Math.round(error)) * 0.35, -0.05, 0.05) : 0;
    const pace = 0.04 + 0.07 * clamp(this.tempo / 120, 0.4, 1.6) + 0.06 * bass;
    const free = clamp(settings.speed * (pace + this.push + 0.08 * this.release) * (1 - 0.25 * this.inhale), 0, 0.42);
    const locked = lapSpeed + phaseCorrection;
    const target = running ? free + (locked - free) * this.lock : 0;

    // Exact critically damped spring step for a constant target over this frame.
    const omega = 2 / ((target > this.speed ? 0.22 : 0.42) * inertia);
    const offset = this.speed - target;
    const slope = this.speedVelocity + omega * offset;
    const decay = Math.exp(-omega * dt);
    this.speed = clamp(target + (offset + slope * dt) * decay, 0, 0.8);
    this.speedVelocity = (this.speedVelocity - omega * slope * dt) * decay;
    this.head = (this.head + this.speed * dt) % 1;
    const length = (0.26 + 0.2 * this.energy + 0.06 * this.surge) * settings.length * (1 - 0.3 * this.inhale);
    this.length = follow(this.length, clamp(length, 0.12, 0.6), dt, 1.2 * inertia, 1.2 * inertia);
    this.spot = follow(this.spot, this.spotAim, dt, 0.8 * inertia, 0.8 * inertia);

    // What the music asks for. The slow swing makes the order turn round even in a steady part.
    const swing = Math.sin(now * 0.17);
    const flipHead = Math.max(0, swing);
    const flipTail = Math.max(0, -swing);
    const { widthAim, shadeAim } = this;
    widthAim[0] = this.burst * 0.9 + flipHead * 0.2;
    widthAim[1] = high * 0.8 + flipTail * 0.2;
    widthAim[2] = bass;
    widthAim[3] = mid * (1 - bass * 0.5);
    widthAim[4] = this.surge;
    shadeAim[0] = this.surge * 0.8 + flipHead * 0.6;
    shadeAim[1] = (1 - this.energy) * 0.7 + flipTail * 0.6;
    shadeAim[2] = mid * 0.7;
    shadeAim[3] = bass * 0.6;
    shadeAim[4] = high * 0.8;
    for (let k = 0; k < CURVES; k++) {
      // Slow in both directions: a change of shape is always a cross-fade.
      this.widthWeights[k] = follow(this.widthWeights[k], widthAim[k], dt, 0.55 * inertia, 0.7 * inertia);
      this.shadeWeights[k] = follow(this.shadeWeights[k], shadeAim[k], dt, 0.55 * inertia, 0.7 * inertia);
    }
    this.tone = follow(this.tone, clamp(0.5 + (high - bass) * 0.8 + 0.2 * Math.sin(now * 0.25)), dt, 0.6 * inertia, 0.6 * inertia);
    const dimAim = 0.12 + 0.3 * (1 - this.energy) * (1 - this.burst) + 0.035 * this.inhale;
    this.dim = follow(this.dim, dimAim, dt, Math.max(0.3, 0.3 * inertia), Math.max(0.3, 0.8 * inertia));
    this.limitInside(running ? this.dim * settings.innerGlow : 0,
      running ? (this.burst * 0.55 + this.surge * 0.25) * settings.innerGlow : 0, dt);

    const { width, shade, sparkle } = this.output;
    width.fill(0);
    shade.fill(0.5);
    sparkle.fill(0);
    const widthGain = 0.85 + 0.5 * this.energy + 0.35 * this.burst;
    for (let i = 0; i < SAMPLES; i++) {
      const behind = (((this.head - i / SAMPLES) % 1) + 1) % 1;
      if (behind >= this.length) continue;
      const s = 1 - behind / this.length;
      // Soft at the tail, a firmer front at the head.
      const envelope = smoothstep(0, 0.2, s) * smoothstep(0, 0.06, 1 - s);
      const values = curves(s, this.spot, this.curveValues);
      width[i] = Math.min(LEVEL_MAX, envelope * (0.15 + 0.85 * blendCurves(this.widthWeights, values)) * widthGain);
      shade[i] = 0.06 + 0.88 * blendCurves(this.shadeWeights, values);
    }
    for (let slot = 0; slot < MAX_SPARKLES; slot++) {
      const point = this.sparkles[slot];
      if (point.age >= point.life) continue;
      point.age = Math.min(point.age + dt, point.life);
      const u = (((this.head - (1 - point.s) * this.length) % 1) + 1) % 1;
      const fade = Math.sin((Math.PI * point.age) / point.life);
      const center = u * SAMPLES;
      for (let sample = Math.ceil(center - SAMPLES * 0.02); sample <= center + SAMPLES * 0.02; sample++) {
        const i = (sample + SAMPLES) % SAMPLES;
        const d = Math.abs(sample - center) / SAMPLES;
        if (d < 0.02) sparkle[i] = Math.max(sparkle[i], fade * Math.exp(-((d / 0.006) ** 2)));
      }
    }
    this.output.tone = this.tone;
    this.output.burst = this.burst;
    return this.output;
  }
}

const unitFeature = (value: number) => Number.isFinite(value) ? clamp(value) : 0;

/** Rotates a colour's hue; RGB in 0..255. */
export function turnHue(rgb: readonly [number, number, number], degrees: number): [number, number, number] {
  const [r, g, b] = rgb.map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  h = (h * 60 + degrees + 720) % 360;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}

const VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 res;
uniform sampler2D body;
uniform vec3 colourA;
uniform vec3 colourB;
uniform float tone;
uniform float clock;
uniform float burst;
uniform float dim;
uniform float wash;
uniform float fade;
uniform float hairline;
uniform float maxReach;
uniform float cornerRadius;
uniform float widthScale;
uniform float softness;
out vec4 outColour;

const float LEVEL_MAX = ${LEVEL_MAX.toFixed(2)};
const float HALF_PI = 1.57079632679;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// The light one edge throws on this pixel. The texture holds, along the rim, how wide the light
// is (r), its tone from deep through the colour to pale (g) and white points (b). Everything
// falls off smoothly with the distance from the edge. rgb is light, a is strength.
vec4 edge(float d, float u, float vmin, vec3 base) {
  vec4 tex = textureLod(body, vec2(u + 0.5 / ${SAMPLES}.0, 0.5), 0.0);
  float width = tex.r * LEVEL_MAX;
  float shade = tex.g;
  float spark = tex.b;
  vec3 deep = base * 0.22;
  vec3 pale = mix(base, vec3(1.0), 0.55);
  vec3 tint = shade < 0.5 ? mix(deep, base, shade * 2.0) : mix(base, pale, (shade - 0.5) * 2.0);
  float spread = widthScale * softness;
  float reach = vmin * (0.008 + 0.07 * pow(width, 1.2)) * (1.0 + 0.9 * burst) * spread;
  float envelope = smoothstep(0.0, 0.03, width);
  float core = exp(-d / (vmin * (0.0016 + 0.0045 * width) * spread)) * envelope;
  float glow = exp(-d / (reach * 0.42)) * (0.3 + 0.7 * width) * envelope;
  float haze = exp(-pow(d / (reach * 1.5), 2.0)) * 0.22 * (0.4 + width) * envelope;
  float strength = clamp(0.55 + width * 0.6, 0.0, 1.0);
  float point = spark * (exp(-d / (vmin * 0.005)) * 1.2 + exp(-d / (vmin * 0.02)) * 0.35);
  float body = core * strength * (1.0 - 0.2 * max(0.0, softness - 1.0)) + glow * 0.85 + haze;
  vec3 light = tint * body + vec3(1.0) * point;
  // The hairline: always there, very thin and faint.
  float hair = exp(-d / (vmin * 0.0009)) * 0.3 * hairline;
  light = light * fade + pale * hair;
  return vec4(light, (body + point) * fade + hair);
}

// Interpolate across the texture's wrap at the top-left corner.
vec4 rimMix(vec4 sideU, float arcU, float amount) {
  return sideU + amount * (fract(arcU - sideU + 0.5) - 0.5);
}

float roundedDistance(float x, float y, float radius) {
  float qx = radius - x;
  float qy = radius - y;
  return qx > 0.0 && qy > 0.0 ? sqrt(qx * qx + qy * qy) - radius : -min(x, y);
}

vec4 rim(vec2 p, vec4 distances, vec2 q, float radius, float nearest, float d, float vmin) {
  vec2 straight = res - 2.0 * radius;
  float arc = HALF_PI * radius;
  float total = 2.0 * (straight.x + straight.y) + 4.0 * arc;
  vec2 along = clamp(p - radius, vec2(0.0), straight);
  vec4 u = vec4(along.x, straight.x + arc + along.y,
    2.0 * straight.x + straight.y + 2.0 * arc - along.x,
    2.0 * (straight.x + straight.y) + 3.0 * arc - along.y) / total;

  // The four edge contributions form a partition of unity wherever they meet.
  float blendSpan = max(1.0, min(vmin * 0.04, radius * 0.5 + vmin * 0.01));
  vec4 weights = 1.0 - smoothstep(vec4(0.0), vec4(blendSpan), distances - nearest);
  weights /= dot(weights, vec4(1.0));

  if (radius > 0.0 && max(q.x, q.y) > 0.0 && min(q.x, q.y) > -blendSpan) {
    vec2 corner = max(q, vec2(0.0));
    // The arc coordinate is exact at the rim. Soften the projection near the arc's
    // centre, where a pixel can be equidistant from every point on the curve.
    float angle = atan(corner.y, max(0.00001, corner.x));
    bool left = p.x < res.x * 0.5;
    bool top = p.y < res.y * 0.5;
    float arcU = top
      ? (left ? total - arc + angle * radius : straight.x + (HALF_PI - angle) * radius)
      : (left ? 2.0 * straight.x + straight.y + 3.0 * arc - angle * radius
              : straight.x + straight.y + arc + angle * radius);
    float mixIn = smoothstep(0.0, radius, length(corner))
      * smoothstep(-blendSpan, 0.0, min(q.x, q.y));
    u = rimMix(u, arcU / total, mixIn);
  }

  vec3 base = mix(colourA, colourB, tone * 0.6);
  vec4 sum = vec4(0.0);
  if (weights.x > 0.0) sum += weights.x * edge(d, u.x, vmin, base);
  if (weights.y > 0.0) sum += weights.y * edge(d, u.y, vmin, base);
  if (weights.z > 0.0) sum += weights.z * edge(d, u.z, vmin, base);
  if (weights.w > 0.0) sum += weights.w * edge(d, u.w, vmin, base);
  return sum;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  float vmin = min(res.x, res.y);
  vec4 distances = vec4(p.y, res.x - p.x, res.y - p.y, p.x);
  float nearest = min(min(distances.x, distances.y), min(distances.z, distances.w));
  float radius = cornerRadius * vmin;
  vec2 axisDistance = min(p, res - p);
  vec2 q = radius - axisDistance;
  // Rounded rectangle rim distance. Outside the curve the light falls off as well.
  float signedDistance = roundedDistance(axisDistance.x, axisDistance.y, radius);
  float d = abs(signedDistance);
  vec4 sum = vec4(0.0);
  if (d < vmin * maxReach) {
    sum = rim(p, distances, q, radius, nearest, d, vmin)
      * (1.0 - smoothstep(maxReach * 0.8, maxReach, d / vmin));
  }
  // The inside: a dark veil in calm parts, and a warm wash of the light's colour on a burst.
  float depth = max(0.0, -signedDistance);
  float inside = smoothstep(vmin * 0.02, vmin * 0.55, depth);
  float veil = dim * ${DIM_ALPHA} * inside;
  float washA = wash * ${WASH_ALPHA} * exp(-d / (vmin * 0.3));
  vec3 warm = mix(colourA, vec3(1.0), 0.25) * washA;
  float a = clamp(sum.a, 0.0, 1.0);
  vec3 rgb = min(sum.rgb + warm, vec3(1.0));
  a = clamp(a + washA, 0.0, 1.0);
  rgb = min(rgb, vec3(a));
  float alpha = 1.0 - (1.0 - a) * (1.0 - veil);
  // A little noise so the long falloff never shows bands.
  rgb += (hash(gl_FragCoord.xy + clock) - 0.5) / 255.0 * step(0.002, alpha);
  outColour = vec4(clamp(rgb, vec3(0.0), vec3(alpha)), alpha);
}`;

const UNIFORMS = [
  "res", "body", "colourA", "colourB", "tone", "clock", "burst", "dim", "wash", "fade", "hairline",
  "maxReach", "cornerRadius", "widthScale", "softness",
];
const SETTING_KEYS = Object.keys(DEFAULT_EDGE_LIGHT) as (keyof EdgeLightSettings)[];
const STILL = stillFrame();

/** Paints the light with a shader. */
export class EdgeGlow {
  private readonly engine = new FlowEngine();
  private readonly gl: WebGL2RenderingContext | null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private settings: Readonly<EdgeLightSettings> = DEFAULT_EDGE_LIGHT;
  private cover: readonly [number, number, number] = [236, 178, 74];
  private accent = this.cover;
  private turned: readonly [number, number, number] = turnHue(this.accent, -38);
  private enabled = false;
  private playing = false;
  private paused = false;
  private running = false;
  private fade = 0;
  private frame: number | null = null;
  private last = 0;
  private nextDraw = 0;
  private fps = 0;
  private readonly bytes = new Uint8Array(SAMPLES * 4);
  private readonly motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true, antialias: false });
    canvas.hidden = true;
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.program = null;
      this.texture = null;
      this.update();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.build();
      this.resize();
    });
    this.build();
    this.resize();
    addEventListener("resize", () => this.resize());
    document.addEventListener("visibilitychange", () => this.resize());
    this.motion?.addEventListener("change", () => this.update());
  }

  private build(): void {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        if (gl.isContextLost()) return null;
        const error = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(error ?? "Could not compile the edge light shader");
      }
      return shader;
    };
    const vertex = compile(gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    if (!vertex || !fragment || !program) return;
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (gl.isContextLost()) return;
      const error = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(error ?? "Could not link the edge light program");
    }
    gl.useProgram(program);
    this.program = program;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, SAMPLES, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.bytes);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    for (const name of UNIFORMS) this.uniforms[name] = gl.getUniformLocation(program, name);
    gl.uniform1i(this.uniforms.body, 0);
    gl.clearColor(0, 0, 0, 0);
  }

  setColour(accent: readonly [number, number, number]): void {
    this.cover = [accent[0], accent[1], accent[2]];
    this.updateColours();
  }

  /** Apply a settings patch. Use a full sanitized snapshot to replace every field. */
  configure(settings: Readonly<Partial<EdgeLightSettings>>): void {
    const next = clampEdgeLight({ ...this.settings, ...settings });
    if (SETTING_KEYS.every((key) => this.settings[key] === next[key])) return;
    this.settings = next;
    this.engine.configure(next);
    this.updateColours();
  }

  private updateColours(): void {
    const { colourMode, customColour } = this.settings;
    if (colourMode === "custom") {
      const rgb = Number.parseInt(customColour.slice(1), 16);
      this.accent = [rgb >> 16, (rgb >> 8) & 255, rgb & 255];
    } else {
      this.accent = this.cover;
    }
    this.turned = colourMode === "coverShift" ? turnHue(this.accent, -38) : this.accent;
    if (this.frame === null && !this.canvas.hidden && !this.paused) this.draw(STILL, 0);
  }

  setEnabled(on: boolean): void {
    if (this.enabled === on) return;
    this.enabled = on;
    this.update();
  }

  setPlaying(on: boolean): void {
    if (this.playing === on) return;
    this.playing = on;
    this.update();
  }

  setPaused(on: boolean): void {
    if (this.paused === on) return;
    this.paused = on;
    if (on) this.update();
    else this.resize();
  }

  audio(features: AudioFeatures): void {
    if (this.running && !document.hidden) this.engine.feed(features, performance.now() / 1000);
  }

  private resize(): void {
    if (this.program && !document.hidden && !this.paused) {
      const width = Math.max(1, Math.round(innerWidth));
      const height = Math.max(1, Math.round(innerHeight));
      if (this.canvas.width !== width) this.canvas.width = width;
      if (this.canvas.height !== height) this.canvas.height = height;
      this.gl?.viewport(0, 0, width, height);
    }
    this.update();
  }

  private update(): void {
    this.canvas.hidden = !this.enabled || !this.program || document.hidden;
    const canAnimate = !this.canvas.hidden && !this.motion?.matches;
    const run = canAnimate && this.playing && !this.paused;
    const stopped = this.running && !run;
    if (stopped) this.engine.resetAudio();
    this.running = run;
    if (!canAnimate || (stopped && this.fade === 0)) {
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      this.fade = 0;
      this.engine.clearTransient();
      if (!this.canvas.hidden && !this.paused) this.draw(STILL, 0);
    } else if (run && this.frame === null) {
      this.last = performance.now();
      this.nextDraw = this.last;
      this.fps = 0;
      this.frame = requestAnimationFrame(this.tick);
    } else if (this.frame === null && !this.paused) {
      this.draw(STILL, 0);
    }
  }

  private readonly tick = (time: number): void => {
    this.frame = null;
    if (document.hidden || !this.program) {
      this.update();
      return;
    }
    const fps = this.running && this.engine.hasRecentBeat(time / 1000) ? this.settings.fpsCap : 30;
    const interval = 1000 / fps;
    if (fps !== this.fps) {
      this.nextDraw = this.last + interval;
      this.fps = fps;
    }
    if (time + 0.25 < this.nextDraw) {
      this.frame = requestAnimationFrame(this.tick);
      return;
    }
    const dt = clamp((time - this.last) / 1000, 0, 0.1);
    this.last = time;
    this.nextDraw = Math.max(this.nextDraw + interval, time + interval * 0.25);
    this.fade = clamp(this.fade + dt * (this.running ? 1 / 0.5 : -1 / 0.8));
    const frame = this.engine.step(dt, time / 1000, this.running);
    if (!this.running && this.fade === 0 && frame.dim === 0 && frame.wash === 0) {
      this.draw(STILL, 0);
      this.engine.clearTransient();
      return;
    }
    this.draw(frame, time / 1000, smoothstep(0, 1, this.fade));
    this.frame = requestAnimationFrame(this.tick);
  };

  private draw(frame: FlowFrame, now: number, fade = 0): void {
    const gl = this.gl;
    if (!gl || !this.program) return;
    const hairline = this.settings.idle === "hairline" ? 1 : fade;
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (hairline === 0 && fade === 0 && frame.dim === 0 && frame.wash === 0) return;
    let widest = 0;
    for (let i = 0; i < SAMPLES; i++) {
      widest = Math.max(widest, frame.width[i]);
      this.bytes[i * 4] = Math.round(clamp(frame.width[i] / LEVEL_MAX) * 255);
      this.bytes[i * 4 + 1] = Math.round(clamp(frame.shade[i]) * 255);
      this.bytes[i * 4 + 2] = Math.round(clamp(frame.sparkle[i]) * 255);
      this.bytes[i * 4 + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SAMPLES, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.bytes);
    gl.uniform2f(this.uniforms.res, this.canvas.width, this.canvas.height);
    gl.uniform3f(this.uniforms.colourA, this.accent[0] / 255, this.accent[1] / 255, this.accent[2] / 255);
    gl.uniform3f(this.uniforms.colourB, this.turned[0] / 255, this.turned[1] / 255, this.turned[2] / 255);
    gl.uniform1f(this.uniforms.tone, frame.tone * fade);
    gl.uniform1f(this.uniforms.clock, now % 60);
    gl.uniform1f(this.uniforms.burst, frame.burst);
    gl.uniform1f(this.uniforms.dim, frame.dim);
    gl.uniform1f(this.uniforms.wash, frame.wash);
    gl.uniform1f(this.uniforms.fade, fade);
    gl.uniform1f(this.uniforms.hairline, hairline);
    gl.uniform1f(this.uniforms.cornerRadius, this.settings.cornerRadius);
    gl.uniform1f(this.uniforms.widthScale, this.settings.width);
    gl.uniform1f(this.uniforms.softness, this.settings.softness);
    const reach = (0.008 + 0.07 * widest ** 1.2) * (1 + 0.9 * frame.burst);
    const maxReach = clamp(reach * this.settings.width * this.settings.softness * 3, 0.05, MAX_REACH);
    gl.uniform1f(this.uniforms.maxReach, fade === 0 ? 0.012 : maxReach);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
