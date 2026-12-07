import { gsap } from "gsap";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LyricLine } from "../ipc";
import { driftLayout } from "./drift";
import { LyricsView } from "./lyrics";

const lines: LyricLine[] = [
  { text: "cut table, a racks", start_ms: 0, end_ms: 1800, words: [
    { text: "cut", start_ms: 0 }, { text: "table,", start_ms: 450 },
    { text: "a", start_ms: 900 }, { text: "racks", start_ms: 1350 },
  ] },
  { text: "من الليل", start_ms: 1800, end_ms: 2700, words: [
    { text: "من", start_ms: 1800 }, { text: "الليل", start_ms: 2250 },
  ] },
];

/** The gap before the next line is longer than the carry window, so the last words exit. */
const spaced: LyricLine[] = [
  { text: "Alpha beta", start_ms: 0, end_ms: 1000, words: [
    { text: "Alpha", start_ms: 0 }, { text: "beta", start_ms: 500 },
  ] },
  { text: "Gamma", start_ms: 4000, end_ms: 4500, words: [{ text: "Gamma", start_ms: 4000 }] },
];

describe("driftLayout", () => {
  it("keeps the sung word large and stacks the words already sung above it, shrinking and dimming them", () => {
    const slots = [4, 5, 6, 7].map((active) => driftLayout(4, active)!);
    expect(slots.map(({ y }) => y)).toEqual([0, -1.05, -1.75, -1.75]);
    expect(slots.map(({ scale }) => scale)).toEqual([1, 0.38, 0.3, 0.3]);
    expect(slots.map(({ opacity }) => opacity)).toEqual([1, 0.5, 0.28, 0]);
    expect(slots.map(({ x }) => x)).toEqual([-0.6, -0.6, -0.6, -0.6]);
    expect(driftLayout(5, 5)?.x).toBe(0.6);
  });

  it("keeps words that are not sung yet hidden", () => {
    expect(driftLayout(4, 3)).toBeUndefined();
  });
});

describe("Drift playback", () => {
  let box: HTMLElement;
  let view: LyricsView;
  const slot = (n: number) => box.querySelector<HTMLElement>(`[data-slot="${n}"]`)!;
  const label = (n: number) => slot(n)?.querySelector(".drift-label")?.textContent;
  const word = (text: string) => [...box.querySelectorAll<HTMLElement>(".drift-word")]
    .find((node) => node.querySelector(".drift-label")?.textContent === text);

  function start(reduced = false, content = lines) {
    vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
    box = document.body.appendChild(document.createElement("div"));
    view = new LyricsView(box);
    view.setMotion("drift");
    view.setLines(content);
  }

  afterEach(() => {
    view.setLines(null);
    box.remove();
    vi.unstubAllGlobals();
  });

  it("stacks the sung words above the sung word", () => {
    start();
    view.jumpTo(1350);
    expect([label(0), label(1), label(2)]).toEqual(["racks", "a", "table,"]);
    expect(label(3)).toBeUndefined();
    expect(word("الليل")?.hasAttribute("data-slot")).toBe(false);
  });

  it("carries the last two words into a line that starts right after them", () => {
    start();
    view.jumpTo(1350);
    const racks = slot(0);
    const next = word("من")!;
    view.tick(1800);
    expect(slot(0)).toBe(next);
    expect(label(1)).toBe("racks");
    expect(label(2)).toBe("a");
    expect(racks.isConnected).toBe(true);
    expect(box.querySelectorAll(".is-drift")).toHaveLength(1);
  });

  it("smears the entrance of a newly sung word with two trailing copies", () => {
    start();
    view.jumpTo(1350);
    view.tick(1800);
    const entering = word("من")!;
    const ghosts = [...entering.querySelectorAll<HTMLElement>(".drift-ghost")];
    expect(ghosts).toHaveLength(2);
    expect(gsap.getTweensOf(entering.style).some(({ vars }) => vars.duration === 0.12 && vars.scale === "1 1")).toBe(true);
    expect(ghosts[0].style.translate).toBe("0.25em");
  });

  it("smears the sung word out on a line change without radial streaks", () => {
    start(false, spaced);
    view.jumpTo(500);
    const beta = slot(0);
    view.tick(4000);
    expect(box.querySelector(".drift-streak")).toBeNull();
    expect(beta.isConnected).toBe(true);
    const exit = gsap.getTweensOf(beta.style).find(({ vars }) => vars.scale === "2.6 1")!;
    expect(exit.vars.translate).toContain("1.8em");
    exit.parent!.progress(1);
    expect(beta.isConnected).toBe(false);
  });

  it("keeps the sung word centred and adds no smear or trailing copies in reduced motion", () => {
    start(true);
    view.jumpTo(1350);
    view.tick(1800);
    const sung = word("من")!;
    expect(sung.style.translate).toBe("0em calc(0 * var(--drift-step))");
    expect(sung.style.scale).toBe("1");
    expect(box.querySelector(".drift-streak, .drift-ghost")).toBeNull();
  });
});
