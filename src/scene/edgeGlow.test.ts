import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blend, BURST_GAP, CURVES, curves, EdgeGlow, FlowEngine, follow, INNER_DELTA_CAP, LEVEL_MAX,
  ringDistance, SAMPLES, stillFrame, tempoFromBeats, turnHue,
} from "./edgeGlow";
import { clampEdgeLight, DEFAULT_EDGE_LIGHT, PRESETS, RANGES } from "./edgeLightSettings";
import type { AudioFeatures } from "../scenes/camera";

const quiet = { bass: 0, mid: 0, high: 0, energy: 0, beat: false, beatStrength: 0 };
const loud = { bass: 1, mid: 1, high: 1, energy: 1, beat: false, beatStrength: 0 };

/** Runs the engine at 60 fps and returns the last frame. */
function run(engine: FlowEngine, seconds: number, from = 0, features?: AudioFeatures) {
  if (features) engine.feed(features, from);
  let frame = engine.step(1 / 60, from);
  for (let t = 1 / 60; t < seconds; t += 1 / 60) {
    if (features) engine.feed(features, from + t);
    frame = engine.step(1 / 60, from + t);
  }
  return frame;
}

describe("follow and ringDistance", () => {
  it("rises faster than it falls", () => {
    expect(follow(0, 1, 0.05)).toBeGreaterThan(1 - follow(1, 0, 0.05));
  });
  it("measures the short way round the closed rim", () => {
    expect(ringDistance(0.95, 0.05)).toBeCloseTo(0.1);
    expect(ringDistance(0.2, 0.7)).toBeCloseTo(0.5);
  });
});

describe("spectrum curves", () => {
  it("are bright where they say they are", () => {
    const head = curves(1, 0.5);
    const tail = curves(0, 0.5);
    expect(head[0]).toBe(1);
    expect(tail[1]).toBe(1);
    expect(curves(0.5, 0.5)[2]).toBeCloseTo(1);
    expect(curves(0, 0.5)[3]).toBeCloseTo(1);
    expect(curves(0.8, 0.8)[4]).toBeCloseTo(1);
  });
  it("blend to a value inside 0..1 for any weights", () => {
    for (const weights of [[1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [5, 0, 0, 0, 0], [0.1, 0.1, 0.1, 0.1, 0.1]]) {
      for (let s = 0; s <= 1; s += 0.1) {
        const value = blend(weights, s, 0.4);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
    expect(CURVES).toBe(5);
  });
  it("turn from a bright head to a bright tail when the weights swap", () => {
    expect(blend([1, 0, 0, 0, 0], 0.95, 0.5)).toBeGreaterThan(blend([1, 0, 0, 0, 0], 0.05, 0.5));
    expect(blend([0, 1, 0, 0, 0], 0.05, 0.5)).toBeGreaterThan(blend([0, 1, 0, 0, 0], 0.95, 0.5));
  });
});

describe("tempoFromBeats", () => {
  it("reads the tempo from steady beats and ignores nonsense gaps", () => {
    expect(tempoFromBeats([0, 0.5, 1, 1.5, 2])).toBeCloseTo(120);
    expect(tempoFromBeats([0, 0.5, 1, 6, 6.5, 7])).toBeCloseTo(120);
  });
  it("says nothing when it has too few beats", () => {
    expect(tempoFromBeats([0, 0.5])).toBeNull();
  });
});

describe("FlowEngine", () => {
  it("circles the rim, faster for a faster, bassier song", () => {
    const slow = new FlowEngine();
    run(slow, 2, 0, quiet);
    const fast = new FlowEngine();
    run(fast, 2, 0, { ...quiet, bass: 1, energy: 1 });
    expect(fast.speed).toBeGreaterThan(slow.speed);
    const before = fast.head;
    run(fast, 1, 2);
    expect(fast.head).not.toBe(before);
  });

  it("gets a push on a beat that fades again", () => {
    const engine = new FlowEngine();
    engine.feed(quiet, 0);
    run(engine, 3);
    const rest = engine.speed;
    engine.feed({ ...quiet, beat: true, beatStrength: 1 }, 3);
    run(engine, 0.3, 3);
    const pushed = engine.speed;
    run(engine, 4, 3.3);
    expect(pushed).toBeGreaterThan(rest);
    expect(engine.speed).toBeLessThan(pushed);
  });

  it("learns the tempo from the beats", () => {
    const engine = new FlowEngine();
    for (let i = 0; i < 12; i++) {
      engine.feed({ ...quiet, beat: true, beatStrength: 0.8 }, i * 0.4);
      engine.step(0.4, i * 0.4);
    }
    expect(engine.tempo).toBeGreaterThan(130);
  });

  it("draws one body on the hairline and nothing elsewhere", () => {
    const engine = new FlowEngine();
    const frame = run(engine, 2, 0, loud);
    const lit = [...frame.width].filter((w) => w > 0.01).length;
    expect(lit).toBeGreaterThan(SAMPLES * 0.15);
    expect(lit).toBeLessThan(SAMPLES * 0.75);
  });

  it("never goes past the width cap and keeps the tone in range", () => {
    const engine = new FlowEngine();
    for (let i = 0; i < 40; i++) engine.feed({ ...loud, beat: true, beatStrength: 1 }, i * 0.21);
    const frame = run(engine, 3, 9);
    expect(Math.max(...frame.width)).toBeLessThanOrEqual(LEVEL_MAX);
    for (const value of frame.shade) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it("changes the tone along the body smoothly: no jumps between neighbouring samples", () => {
    const engine = new FlowEngine();
    engine.feed({ bass: 0.8, mid: 0.5, high: 0.9, energy: 0.8, beat: true, beatStrength: 1 }, 0);
    const frame = run(engine, 2);
    let widest = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const next = (i + 1) % SAMPLES;
      if (frame.width[i] > 0.05 && frame.width[next] > 0.05) widest = Math.max(widest, Math.abs(frame.shade[i] - frame.shade[next]));
    }
    expect(widest).toBeLessThan(0.15);
  });

  it("cross-fades when the song turns round: the head fades while the tail brightens", () => {
    const engine = new FlowEngine();
    // A surge (high energy over a quiet average) asks for a bright head.
    engine.feed({ ...loud, energy: 1 }, 0);
    run(engine, 0.6);
    const headFirst = engine.shadeOf(0.95) - engine.shadeOf(0.05);
    // Silence asks for a bright tail.
    engine.feed(quiet, 0.6);
    const during: number[] = [];
    for (let t = 0; t < 4; t += 1 / 60) {
      engine.step(1 / 60, 0.6 + t);
      during.push(engine.shadeOf(0.95) - engine.shadeOf(0.05));
    }
    expect(headFirst).toBeGreaterThan(0);
    expect(during[during.length - 1]).toBeLessThan(headFirst);
    // No single frame changes the head-to-tail balance by more than a small step.
    let biggest = 0;
    for (let i = 1; i < during.length; i++) biggest = Math.max(biggest, Math.abs(during[i] - during[i - 1]));
    expect(biggest).toBeLessThan(0.04);
  });

  it("darkens the inside when calm and warms it on a burst", () => {
    const calm = new FlowEngine();
    calm.feed(quiet, 0);
    const calmFrame = run(calm, 4);
    const hit = new FlowEngine();
    hit.feed({ ...loud, beat: true, beatStrength: 1 }, 0);
    const hitFrame = run(hit, 0.1);
    expect(calmFrame.dim).toBeGreaterThan(0.2);
    expect(hitFrame.wash).toBeGreaterThan(calmFrame.wash);
    expect(hitFrame.burst).toBeGreaterThan(0.5);
  });

  it("begins with the same frames when explicitly given the baseline", () => {
    const implicit = new FlowEngine(() => 0.42);
    const explicit = new FlowEngine(() => 0.42);
    explicit.configure(DEFAULT_EDGE_LIGHT);
    for (let i = 0; i < 300; i++) {
      const time = i / 60;
      if (i % 2 === 0) {
        const frame = { bass: 0.7, mid: 0.4, high: 0.5, energy: i < 180 ? 0.8 : 0.2, beat: i % 24 === 0, beatStrength: 1 };
        implicit.feed(frame, time);
        explicit.feed(frame, time);
      }
      expect(explicit.step(1 / 60, time)).toEqual(implicit.step(1 / 60, time));
      expect(explicit.head).toBe(implicit.head);
    }
    const steady = new FlowEngine();
    run(steady, 12, 0, quiet);
    expect(steady.speed).toBeCloseTo(0.04 + 0.07 * (100 / 120), 4);
    expect(steady.length).toBeCloseTo(0.26, 4);
  });

  it("glides into live settings while keeping phase, tempo, shape and the same frame buffers", () => {
    const engine = new FlowEngine(() => 0.25);
    for (let i = 0; i < 8; i++) {
      engine.feed({ ...loud, beat: true, beatStrength: 0.85 }, i * 0.4);
      run(engine, 0.4, i * 0.4);
    }
    const before = engine.step(1 / 60, 3.2);
    const { head, speed, tempo, length } = engine;
    const shade = engine.shadeOf(0.9);
    engine.configure({ ...DEFAULT_EDGE_LIGHT, speed: 2, length: 1.8 });
    expect(engine).toMatchObject({ head, speed, tempo, length });
    expect(engine.shadeOf(0.9)).toBe(shade);
    const after = engine.step(1 / 60, 3.2 + 1 / 60);
    expect(after).toBe(before);
    expect(Math.abs(engine.speed - speed)).toBeLessThan(0.02);
    expect(engine.length - length).toBeLessThan(0.01);
    run(engine, 5, 3.3, loud);
    expect(engine.length).toBeGreaterThan(0.58);
    expect(engine.speed).toBeGreaterThan(speed);
  });

  it("finds the lap speed and phase of a steady four-beat bar clock", () => {
    const engine = new FlowEngine();
    engine.configure({ ...DEFAULT_EDGE_LIGHT, tempoLock: true, lapBars: 4 });
    for (let i = 0; i <= 32 * 60; i++) {
      const time = i / 60;
      if (i % 30 === 0) engine.feed({ ...quiet, beat: true, beatStrength: 0.1 }, time);
      engine.step(1 / 60, time);
    }
    expect(engine.tempo).toBeCloseTo(120, 1);
    expect(engine.speed).toBeCloseTo(0.125, 2);
    expect(ringDistance(engine.head, 0)).toBeLessThan(0.04);
    run(engine, 12, 32, quiet);
    expect(engine.speed).toBeCloseTo(0.11, 2);
  });

  it("treats weak beats as timing only and resets its audio after an interruption", () => {
    const engine = new FlowEngine();
    for (let i = 0; i < 20; i++) {
      engine.feed({ ...quiet, beat: true, beatStrength: 0.18 }, i / 3);
      expect(engine.step(1 / 60, i / 3).burst).toBe(0);
    }
    expect(engine.tempo).toBeGreaterThan(175);
    const head = engine.head;
    engine.feed({ ...loud, beat: true, beatStrength: 1 }, 7);
    engine.clearTransient();
    expect(engine.head).toBe(head);
    const frame = engine.step(1 / 60, 7.01);
    expect(engine.tempo).toBe(100);
    expect(frame.burst + frame.wash + Math.max(...frame.sparkle)).toBe(0);
  });

  it("eases in during a breakdown before a gated drop", () => {
    const engine = new FlowEngine(() => 0.25);
    run(engine, 12, 0, loud);
    run(engine, 5, 12, quiet);
    expect(engine.length).toBeLessThan(0.23);
    run(engine, 0.2, 17, loud);
    engine.feed({ ...loud, beat: true, beatStrength: 0.72 }, 17.2);
    const frame = run(engine, 0.09, 17.2, loud);
    expect(frame.burst).toBeGreaterThan(0.9);
    expect(frame.wash).toBeLessThanOrEqual(0.35);
  });
});

describe("flash safety", () => {
  const maxima = Object.fromEntries(Object.entries(RANGES).map(([key, value]) => [key, value.max]));

  it.each([
    { rhythm: "180 BPM", gaps: [1 / 3], displaySteps: [1 / 60] },
    { rhythm: "5 Hz", gaps: [0.2], displaySteps: [1 / 30] },
    { rhythm: "irregular dense beats and frames", gaps: [0.01, 0.19, 0.24, 0.02, 0.09, 0.35], displaySteps: [0.012, 0.036, 0.019, 0.064] },
  ])("limits every sliding second of $rhythm at worst settings", ({ gaps, displaySteps }) => {
    const engine = new FlowEngine(() => 0.42);
    engine.configure(clampEdgeLight({ ...maxima, smoothness: RANGES.smoothness.min, tempoLock: true, lapBars: 1 }));
    const onsets: number[] = [];
    let variation: { time: number; total: number }[] = [{ time: 0, total: 0 }];
    let time = 0;
    let total = 0;
    let nextBeat = 0;
    let beat = 0;
    let previousBurst = 0;
    let previousWash = 0;
    let previousDim = 0;
    let rising = false;
    for (let i = 0; time < 18; i++) {
      const dt = displaySteps[i % displaySteps.length];
      time += dt;
      const bands = i % 7 < 3 ? loud : quiet;
      while (nextBeat <= time) {
        engine.feed({ ...bands, beat: true, beatStrength: 1 }, nextBeat);
        nextBeat += gaps[beat++ % gaps.length];
      }
      engine.feed(bands, time);
      const frame = engine.step(dt, time);
      const increasing = frame.burst > previousBurst + 1e-9;
      if (increasing && !rising) onsets.push(time);
      rising = increasing;
      previousBurst = frame.burst;

      total += Math.abs(frame.dim - previousDim) * 0.55 + Math.abs(frame.wash - previousWash) * 0.28;
      expect(frame.wash).toBeLessThanOrEqual(0.35 + 1e-9);
      previousDim = frame.dim;
      previousWash = frame.wash;
      variation = variation.filter((entry) => time - entry.time <= 0.3);
      expect(total - (variation[0]?.total ?? total)).toBeLessThanOrEqual(INNER_DELTA_CAP + 1e-9);
      variation.push({ time, total });
    }
    expect(onsets.length).toBeGreaterThan(18);
    for (const [i, onset] of onsets.entries()) {
      if (i > 0) expect(onset - onsets[i - 1]).toBeGreaterThanOrEqual(BURST_GAP - 1e-9);
      if (i >= 3) expect(onset - onsets[i - 3]).toBeGreaterThan(1);
    }
  });

  it("keeps the hard burst gap after pause and a settings change", () => {
    const engine = new FlowEngine();
    const hit = { ...loud, beat: true, beatStrength: 1 };
    engine.feed(hit, 0);
    expect(engine.step(1 / 60, 0).burst).toBeGreaterThan(0);
    engine.clearTransient();
    engine.configure(PRESETS.club);
    engine.feed(hit, 0.25);
    const blocked = engine.step(1 / 60, 0.25);
    expect(blocked.burst + Math.max(...blocked.sparkle)).toBe(0);
    engine.feed(hit, 0.48);
    expect(engine.step(1 / 60, 0.48).burst).toBeGreaterThan(0);
  });
});

describe("stillFrame", () => {
  it("is the hairline alone: no body, no veil, no wash", () => {
    const frame = stillFrame();
    expect(Math.max(...frame.width)).toBe(0);
    expect(frame.dim + frame.wash + frame.burst).toBe(0);
  });
});

describe("turnHue", () => {
  it("turns the hue and keeps grey grey", () => {
    expect(turnHue([255, 0, 0], 120)).toEqual([0, 255, 0]);
    expect(turnHue([128, 128, 128], 90)).toEqual([128, 128, 128]);
  });
});

function mountGlow(reducedMotion = false) {
  let now = 0;
  let hidden = false;
  let nextId = 0;
  const queued = new Map<number, FrameRequestCallback>();
  const request = vi.fn((callback: FrameRequestCallback) => {
    const id = ++nextId;
    queued.set(id, callback);
    return id;
  });
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => queued.delete(id));
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: reducedMotion }));
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);

  const canvas = document.createElement("canvas");
  const gl = {
    isContextLost: vi.fn(() => false),
    createShader: vi.fn(() => ({})), shaderSource: vi.fn<(shader: object, source: string) => void>(),
    compileShader: vi.fn(), getShaderParameter: vi.fn(() => true), deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({})), attachShader: vi.fn(), linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true), useProgram: vi.fn(), createBuffer: vi.fn(),
    bindBuffer: vi.fn(), bufferData: vi.fn(), getAttribLocation: vi.fn(() => 0),
    enableVertexAttribArray: vi.fn(), vertexAttribPointer: vi.fn(), createTexture: vi.fn(() => ({})),
    bindTexture: vi.fn(), pixelStorei: vi.fn(), texImage2D: vi.fn(), texParameteri: vi.fn(),
    getUniformLocation: vi.fn((_program: object, name: string) => name),
    uniform1i: vi.fn(), clearColor: vi.fn(), viewport: vi.fn(), texSubImage2D: vi.fn(),
    uniform2f: vi.fn(), uniform3f: vi.fn(), uniform1f: vi.fn<(name: string, value: number) => void>(),
    clear: vi.fn(), drawArrays: vi.fn(),
  };
  vi.spyOn(canvas, "getContext").mockReturnValue(gl as unknown as WebGL2RenderingContext);
  const glow = new EdgeGlow(canvas);
  mounted.push(glow);
  const uniform = (name: string) => gl.uniform1f.mock.calls.findLast(([key]) => key === name)?.[1];
  return {
    glow, canvas, gl, request, queued, uniform,
    advance(ms: number) {
      const end = now + ms;
      while (now + 1e-7 < end) {
        now = Math.min(end, now + 1000 / 120);
        const callbacks = [...queued.values()];
        queued.clear();
        for (const callback of callbacks) callback(now);
      }
    },
    setHidden(value: boolean) {
      hidden = value;
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

const mounted: EdgeGlow[] = [];
afterEach(() => {
  for (const glow of mounted) glow.setEnabled(false);
  mounted.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("EdgeGlow", () => {
  it("fades visibly and then stops all frames during pause, clearing stale audio on resume", () => {
    const { glow, gl, uniform, request, queued, advance } = mountGlow();
    glow.setEnabled(true);
    glow.setPlaying(true);
    advance(700);
    glow.audio({ ...loud, beat: true, beatStrength: 1 });
    advance(100);
    expect(uniform("fade")).toBe(1);
    expect(uniform("burst")).toBeGreaterThan(0.5);
    glow.setPaused(true);
    advance(300);
    expect(uniform("fade")).toBeGreaterThan(0);
    expect(uniform("fade")).toBeLessThan(1);
    glow.audio({ ...loud, beat: true, beatStrength: 1 });
    advance(900);
    expect(uniform("fade")).toBe(0);
    expect(queued.size).toBe(0);
    const draws = gl.drawArrays.mock.calls.length;
    const requests = request.mock.calls.length;
    advance(10_000);
    expect(gl.drawArrays).toHaveBeenCalledTimes(draws);
    expect(request).toHaveBeenCalledTimes(requests);
    glow.setPaused(false);
    expect(queued.size).toBe(1);
    advance(100);
    expect(uniform("burst")).toBe(0);
    expect(uniform("wash")).toBe(0);
  });

  it("stops immediately when hidden and caps draws at 60 active and 30 idle on a 120 Hz display", () => {
    const { glow, gl, queued, advance, setHidden } = mountGlow();
    glow.setEnabled(true);
    glow.setPlaying(true);
    glow.audio({ ...loud, beat: true, beatStrength: 1 });
    gl.drawArrays.mockClear();
    advance(1000);
    expect(gl.drawArrays.mock.calls.length).toBeGreaterThanOrEqual(59);
    expect(gl.drawArrays.mock.calls.length).toBeLessThanOrEqual(60);
    advance(1100);
    gl.drawArrays.mockClear();
    advance(1000);
    expect(gl.drawArrays).toHaveBeenCalledTimes(30);
    setHidden(true);
    expect(queued.size).toBe(0);
    advance(1000);
    expect(gl.drawArrays).toHaveBeenCalledTimes(30);
    setHidden(false);
    expect(queued.size).toBe(1);
    glow.configure({ fpsCap: 30 });
    glow.audio({ ...loud, beat: true, beatStrength: 1 });
    gl.drawArrays.mockClear();
    advance(1000);
    expect(gl.drawArrays).toHaveBeenCalledTimes(30);
  });

  it("applies settings on the next draw and rebuilds the renderer after context loss", () => {
    const { glow, canvas, gl, queued, uniform, advance } = mountGlow();
    glow.setEnabled(true);
    glow.setPlaying(true);
    advance(700);
    glow.configure({ width: 1.6, softness: 1.5, cornerRadius: 0.1, colourMode: "custom", customColour: "#6699cc" });
    expect(gl.createProgram).toHaveBeenCalledTimes(1);
    advance(40);
    expect(uniform("widthScale")).toBe(1.6);
    expect(uniform("softness")).toBe(1.5);
    expect(uniform("cornerRadius")).toBe(0.1);
    expect(uniform("maxReach")).toBeLessThanOrEqual(0.22);
    expect(uniform("fade")).toBe(1);
    expect(gl.uniform3f).toHaveBeenCalledWith("colourA", 0.4, 0.6, 0.8);
    expect(gl.uniform3f).toHaveBeenCalledWith("colourB", 0.4, 0.6, 0.8);

    gl.isContextLost.mockReturnValue(true);
    const loss = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(loss);
    expect(loss.defaultPrevented).toBe(true);
    expect(queued.size).toBe(0);
    const draws = gl.drawArrays.mock.calls.length;
    advance(500);
    expect(gl.drawArrays).toHaveBeenCalledTimes(draws);
    gl.isContextLost.mockReturnValue(false);
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(gl.createProgram).toHaveBeenCalledTimes(2);
    expect(gl.createTexture).toHaveBeenCalledTimes(2);
    expect(gl.createBuffer).toHaveBeenCalledTimes(2);
    advance(40);
    expect(gl.drawArrays.mock.calls.length).toBeGreaterThan(draws);
    expect(uniform("widthScale")).toBe(1.6);
    expect(uniform("cornerRadius")).toBe(0.1);
  });

  it("keeps reduced motion static and clears the idle layer once when switched off", () => {
    const { glow, gl, request, uniform } = mountGlow(true);
    glow.setEnabled(true);
    glow.setPlaying(true);
    expect(request).not.toHaveBeenCalled();
    expect(uniform("fade")).toBe(0);
    expect(uniform("hairline")).toBe(1);
    const draws = gl.drawArrays.mock.calls.length;
    const clears = gl.clear.mock.calls.length;
    glow.configure({ idle: "off" });
    expect(gl.clear).toHaveBeenCalledTimes(clears + 1);
    expect(gl.drawArrays).toHaveBeenCalledTimes(draws);
    expect(request).not.toHaveBeenCalled();
  });

  it("uses a symmetric rim distance with equal straight and diagonal falloff", () => {
    const { gl } = mountGlow();
    const fragment = gl.shaderSource.mock.calls[1][1];
    const body = fragment.match(/float roundedDistance\(float x, float y, float radius\) \{([^}]+)\}/)?.[1];
    expect(body).toBeDefined();
    // This GLSL helper uses scalar arithmetic that also runs in JS.
    const roundedDistance = new Function("x", "y", "radius", "sqrt", "min", body!.replaceAll("float ", "const "));
    const radius = 48;
    const width = 1280;
    const height = 720;
    const distance = (x: number, y: number) => roundedDistance(
      Math.min(x, width - x), Math.min(y, height - y), radius, Math.sqrt, Math.min,
    );
    const diagonal = radius - radius / Math.sqrt(2);
    for (const [x, y] of [[diagonal, diagonal], [13, 20], [48, 2], [50, 50], [52, 20]]) {
      expect(distance(x, y)).toBeCloseTo(distance(y, x), 10);
      expect(distance(x, y)).toBeCloseTo(distance(width - x, y), 10);
      expect(distance(x, y)).toBeCloseTo(distance(x, height - y), 10);
      expect(distance(x, y)).toBeCloseTo(distance(width - x, height - y), 10);
    }
    expect(distance(diagonal, diagonal)).toBeCloseTo(0, 10);
    expect(distance(200, 4)).toBeCloseTo(distance(diagonal + 4 / Math.sqrt(2), diagonal + 4 / Math.sqrt(2)));
    expect(distance(radius - 0.0001, 3)).toBeCloseTo(distance(radius + 0.0001, 3), 8);
    expect(distance(0, 0)).toBeGreaterThan(0);
  });
});
