import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrameMeter, p95 } from "./frameMeter";

describe("p95", () => {
  it("returns 95 for the samples 1 through 100 without reordering them", () => {
    const samples = Array.from({ length: 100 }, (_, index) => index + 1).reverse();

    expect(p95(samples)).toBe(95);
    expect(samples[0]).toBe(100);
    expect(samples[99]).toBe(1);
  });

  it("returns zero for an empty window", () => {
    expect(p95([])).toBe(0);
  });
});

describe("FrameMeter", () => {
  let parent: HTMLElement;
  let callbacks: Map<number, FrameRequestCallback>;

  beforeEach(() => {
    parent = document.createElement("div");
    callbacks = new Map();
    let nextId = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const id = nextId++;
      callbacks.set(id, callback);
      return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      callbacks.delete(id);
    });
  });

  afterEach(() => vi.restoreAllMocks());

  function frame(timestamp: number): void {
    const pending = [...callbacks.values()];
    callbacks.clear();
    for (const callback of pending) callback(timestamp);
  }

  it("shows the nearest-rank p95 of the most recent 300 frame deltas", () => {
    const meter = new FrameMeter(parent);
    meter.start();

    let timestamp = 0;
    frame(timestamp);
    for (let index = 0; index < 16; index++) frame(timestamp += 40);
    for (let index = 0; index < 284; index++) frame(timestamp += 10);
    expect(parent.textContent).toContain("40.0 ms");

    frame(timestamp + 10);
    expect(parent.textContent).toContain("10.0 ms");
  });

  it("keeps a single fixed label and starts a fresh sample window after stop", () => {
    const meter = new FrameMeter(parent);
    meter.start();
    meter.start();

    expect(callbacks.size).toBe(1);
    expect(parent.children).toHaveLength(1);
    expect(parent.firstElementChild).toHaveProperty("style.position", "fixed");
    expect(parent.firstElementChild).toHaveProperty("style.pointerEvents", "none");
    frame(0);
    frame(40);

    meter.stop();
    meter.stop();

    expect(callbacks.size).toBe(0);
    expect(parent.children).toHaveLength(0);

    meter.start();
    frame(500);
    frame(512);
    expect(parent.textContent).toContain("12.0 ms");
  });
});
