import { gsap } from "gsap";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LyricLine } from "../ipc";
import { focusLayout } from "./focus";
import { LyricsView, wordTiming } from "./lyrics";
import { MOTION_STYLES, isMotionStyle } from "./motionStyle";

const lines: LyricLine[] = [
  { text: "Need a centerpiece", start_ms: 100, end_ms: 1300, words: [
    { text: "Need", start_ms: 100 }, { text: "a", start_ms: 450 }, { text: "centerpiece", start_ms: 700 },
  ] },
  { text: "Next line", start_ms: 1300, end_ms: 2200, words: [
    { text: "Next", start_ms: 1400 }, { text: "line", start_ms: 1800 },
  ] },
  { text: "Last", start_ms: 2200, end_ms: 2600, words: [{ text: "Last", start_ms: 2200 }] },
];

describe("Focus layout and timing", () => {
  it("splits long Latin words into graphemes and keeps shaping-sensitive scripts whole", () => {
    expect(focusLayout(["Need", "centerpiece", "go\u0308zlerin", "العربية", "夜に駆ける"]).letters)
      .toEqual([[], [..."centerpiece"], ["g", "o\u0308", "z", "l", "e", "r", "i", "n"], [], []]);
    expect(focusLayout([]).letters).toEqual([]);
  });

  it("uses the following word start and the final line end as word boundaries", () => {
    expect(wordTiming(lines[0])).toEqual([
      { i: 0, start: 100, end: 450 }, { i: 1, start: 450, end: 700 }, { i: 2, start: 700, end: 1300 },
    ]);
  });

  it("registers Focus alongside the existing styles", () => {
    expect(MOTION_STYLES).toEqual(["instagram", "cinematic", "hard", "constellation", "poster", "metro", "drift", "focus", "reel"]);
    expect(isMotionStyle("focus")).toBe(true);
    expect(isMotionStyle("reel")).toBe(true);
  });
});

describe("Focus playback", () => {
  let box: HTMLElement;
  let view: LyricsView;

  function start(reduced = false) {
    vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
    box = document.body.appendChild(document.createElement("div"));
    view = new LyricsView(box);
    view.setMotion("focus");
    view.setLines(lines);
  }

  afterEach(() => {
    view.setLines(null);
    box.remove();
    vi.unstubAllGlobals();
  });

  it("lights and relaxes words from playback time, including between word starts", () => {
    start();
    view.tick(100);
    const lit = [...box.querySelectorAll<HTMLElement>('[data-role="current"] .focus-word:last-child .focus-lit > span')];
    const first = box.querySelector<HTMLElement>('[data-role="current"] .focus-hot')!;
    expect(lit.every(({ style }) => style.opacity === "0")).toBe(true);
    view.tick(240);
    expect(first.style.opacity).toBe("1");
    view.tick(950);
    expect(lit.filter(({ style }) => Number(style.opacity) > 0)).toHaveLength(5);
    expect(lit.at(-1)!.style.opacity).toBe("0");
    expect(Number(first.style.opacity)).toBeCloseTo(0.125);
    view.tick(1300);
    expect(lit.at(-1)!.style.opacity).toBe("0.9");
    expect(first.style.opacity).toBe("0");
  });

  it("promotes the existing preview on the new line's first word and builds the next preview", () => {
    start();
    view.jumpTo(900);
    const preview = box.querySelector('[data-role="preview"]')!;
    expect(preview.getAttribute("aria-label")).toBe("Next line");
    view.tick(1300);
    expect(preview.getAttribute("data-role")).toBe("preview");
    view.tick(1400);
    expect(box.querySelector('[data-role="current"]')).toBe(preview);
    expect(box.querySelector('[data-role="preview"]')?.getAttribute("aria-label")).toBe("Last");
    expect(box.querySelectorAll(".focus-line")).toHaveLength(3);
  });

  it("draws the upcoming line at 0.85 and glides the promoted line up from its preview slot", () => {
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.role === "preview" ? 80 : 0;
    });
    start();
    view.jumpTo(900);
    const preview = box.querySelector<HTMLElement>('[data-role="preview"]')!;
    expect(preview.style.scale).toBe("0.85");
    view.tick(1400);
    expect(box.querySelector('[data-role="current"]')).toBe(preview);
    expect(preview.style.translate).toBe("0px 80px");
    expect(gsap.getTweensOf(preview.style).some(({ vars }) => vars.translate === "0 0px" && vars.scale === 1)).toBe(true);
    vi.restoreAllMocks();
  });

  it("lights the whole word in reduced motion and rebuilds at a seek", () => {
    start(true);
    view.jumpTo(850);
    const lit = box.querySelector<HTMLElement>('[data-role="current"] .focus-word:last-child .focus-lit')!;
    expect(lit.children).toHaveLength(0);
    expect(lit.textContent).toBe("centerpiece");
    expect(lit.style.opacity).toBe("0.9");
    view.jumpTo(200);
    expect(box.querySelectorAll(".focus-stack")).toHaveLength(1);
    expect(box.querySelector<HTMLElement>('[data-role="current"] .focus-word:last-child .focus-lit')!.style.opacity).toBe("0");
  });
});
