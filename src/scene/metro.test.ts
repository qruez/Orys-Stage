import { gsap } from "gsap";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LyricLine } from "../ipc";
import { LyricsView } from "./lyrics";
import type { Point } from "./constellation";
import { metroLayout, metroTravel } from "./metro";

describe("metroLayout", () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => "w".repeat(3 + (i % 4)));
  const angle = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);

  it("runs flat at 3 degrees and bends 45 degrees at every third station", () => {
    const layout = metroLayout(words(7));
    const path = [...layout.points, layout.terminal];
    expect(layout.points).toHaveLength(7);
    expect(angle(path[1], path[2])).toBeCloseTo(3 * Math.PI / 180);
    expect(Math.abs(angle(path[2], path[3]))).toBeCloseTo(Math.PI / 4);
    expect(Math.abs(angle(path[3], path[4]))).toBeCloseTo(3 * Math.PI / 180, 1);
  });

  it("sizes each step to the word it leaves from, so long labels do not overlap", () => {
    const layout = metroLayout(["a", "extraordinary"]);
    expect(layout.steps[0]).toBeCloseTo(3.4);
    expect(layout.steps[1]).toBeCloseTo(0.62 * 13 + 1.6);
  });

  it("starts the next route at the terminal and leaves a branch at the first bend", () => {
    const first = metroLayout(words(7));
    const next = metroLayout(words(3), first.terminal, 1);
    expect(next.entry).toEqual(first.terminal);
    expect(next.points[0]).toEqual({ x: first.terminal.x + 2, y: first.terminal.y - 2 });
    expect(first.branch?.at).toBe(3);
    expect(first.branch?.stops).toHaveLength(2);
    expect(metroLayout(words(3)).branch).toBeNull();
    expect(metroLayout(words(4)).branch).not.toBeNull();
  });

  it("handles empty and single-word lines", () => {
    expect(metroLayout([]).points).toEqual([]);
    expect(metroLayout(["hi"]).points).toEqual([{ x: 0, y: 0 }]);
    expect(metroLayout(["hi"]).steps).toHaveLength(1);
  });

  it("keeps train progress linear between word boundaries and handles tied timestamps", () => {
    const start = { x: 2, y: -2 };
    const end = { x: 6, y: -1 };
    expect(metroTravel(start, end, 100, 500, 0)).toEqual({ ...start, progress: 0 });
    expect(metroTravel(start, end, 100, 500, 300)).toEqual({ x: 4, y: -1.5, progress: 0.5 });
    expect(metroTravel(start, end, 100, 500, 500)).toEqual({ ...end, progress: 1 });
    expect(metroTravel(start, end, 100, 100, 100)).toEqual({ ...end, progress: 1 });
  });
});

describe("Metro playback", () => {
  const lines: LyricLine[] = ["you talking money", "need a hearing aid", "you switch", "again now"].map((text, i) => ({
    text, start_ms: i * 2000, end_ms: (i + 1) * 2000,
    words: text.split(" ").map((word, j) => ({ text: word, start_ms: i * 2000 + j * 400 })),
  }));
  let box: HTMLElement;
  let view: LyricsView;
  const camera = () => box.querySelector<HTMLElement>(".metro-camera")!;
  const route = (state: string) => camera().querySelector<HTMLElement>(`[data-state="${state}"]`)!;
  const segments = () => route("current").querySelectorAll<HTMLElement>(".metro-segment:not(.metro-entry) > .metro-done");

  function start(reduced = false) {
    vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
    box = document.body.appendChild(document.createElement("div"));
    view = new LyricsView(box);
    view.setMotion("metro");
    view.setLines(lines);
  }

  afterEach(() => {
    view.setLines(null);
    box.remove();
    vi.unstubAllGlobals();
  });

  it("moves the train and greys the rail between ticks on the same word", () => {
    start();
    view.tick(0);
    const train = camera().querySelector<HTMLElement>(".metro-train")!;
    expect(segments()[0].style.scale).toBe("0 1");
    const origin = train.style.translate;
    view.tick(200);
    expect(train.style.translate).not.toBe(origin);
    expect(segments()[0].style.scale).toBe("0.5 1");
    view.tick(400);
    expect(Number(segments()[0].style.scale.split(" ")[0])).toBe(1);
    expect(segments()[1].style.scale).toBe("0 1");
    expect(route("current").querySelector(".is-active .metro-label > span")?.textContent).toBe("talking");
    view.tick(1999);
    expect(Number(segments()[2].style.scale.split(" ")[0])).toBeCloseTo(1);
  });

  it("pans the same camera, promotes the preview route, and retires routes behind it", () => {
    start();
    view.tick(0);
    const map = camera();
    const previous = route("current");
    const next = route("preview");
    const entry = next.querySelector<HTMLElement>(".metro-entry > .metro-done")!;
    expect(entry).not.toBeNull();
    expect(previous.style.getPropertyValue("--route-colour")).not.toBe(next.style.getPropertyValue("--route-colour"));
    const train = map.querySelector<HTMLElement>(".metro-train")!;
    view.tick(1999);
    const before = train.style.translate.split(" ").map(Number.parseFloat);
    view.tick(2000);
    expect(camera()).toBe(map);
    expect(route("past")).toBe(previous);
    expect(route("current")).toBe(next);
    expect(map.hasAttribute("data-panning")).toBe(true);
    const atJoin = train.style.translate.split(" ").map(Number.parseFloat);
    expect(atJoin[0] - before[0]).toBeLessThan(0.01);
    view.tick(2050);
    expect(Number.parseFloat(entry.style.scale)).toBeGreaterThan(0);
    expect(segments()[0].style.scale).toBe("0 1");
    (gsap.getTweensOf(map.style)[0].parent as gsap.core.Timeline).progress(1);
    expect(map.style.translate).not.toBe("0em 0em");
    expect(map.hasAttribute("data-panning")).toBe(false);
    view.tick(4000);
    expect(previous.isConnected).toBe(false);
    expect(map.querySelectorAll(".metro-route")).toHaveLength(3);
  });

  it("greys the active segment instantly and skips train and pan in reduced motion", () => {
    start(true);
    view.jumpTo(500);
    const map = camera();
    const origin = map.style.translate;
    expect(Number(segments()[1].style.scale.split(" ")[0])).toBe(1);
    expect(map.querySelector<HTMLElement>(".metro-train")?.style.opacity).toBe("0");
    view.tick(2000);
    expect(camera()).toBe(map);
    expect(map.style.translate).not.toBe(origin);
    expect(map.hasAttribute("data-panning")).toBe(false);
    expect(gsap.getTweensOf(map.style)[0].vars.translate).toBeUndefined();
  });
});
