import { gsap } from "gsap";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LyricLine } from "../ipc";
import { LyricsView, lineLanguage, wordsRevealedAt } from "./lyrics";
import { MOTION_STYLES } from "./motionStyle";

const lines: LyricLine[] = [
  {
    start_ms: 1000,
    end_ms: 3000,
    text: "hey you there",
    words: [
      { start_ms: 1000, text: "hey " },
      { start_ms: 1400, text: "you " },
      { start_ms: 1800, text: "there" },
    ],
  },
  { start_ms: 3000, end_ms: 5000, text: "", words: [] },
  {
    start_ms: 5000,
    end_ms: 8000,
    text: "second line",
    words: [
      { start_ms: 5000, text: "second " },
      { start_ms: 6000, text: "line" },
    ],
  },
];

describe("wordsRevealedAt", () => {
  it.each([
    [999, 0],
    [1400, 2],
    [2500, 3],
  ])("at %i ms reveals %i words", (ms, count) => {
    expect(wordsRevealedAt(lines[0], ms)).toBe(count);
  });
});

describe("LyricsView", () => {
  let box: HTMLElement;
  let view: LyricsView;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    view = new LyricsView(box);
    view.setLines(lines);
  });

  afterEach(() => {
    view.setLines(null);
    box.remove();
    vi.unstubAllGlobals();
  });

  it("in edit mode, uses edit styles and moves the box behind or in front", () => {
    const song: LyricLine[] = [
      { start_ms: 0, end_ms: 1000, text: "the opening line of it", words: [{ start_ms: 0, text: "opening" }] },
      {
        start_ms: 1000, end_ms: 2000, text: "an ordinary verse line here",
        words: "an ordinary verse line here".split(" ").map((text) => ({ start_ms: 1000, text })),
      },
    ];
    view.setEditMode(true);
    view.setLines(song);
    view.jumpTo(0);
    expect(box.querySelector<HTMLElement>(".lyrics-line")?.dataset.style).toBe("launch");
    expect(box.dataset.depth).toBe("front");
    view.jumpTo(1000);
    expect(box.querySelector<HTMLElement>(".lyrics-line")?.dataset.style).toBe("hang");
    expect(box.dataset.depth).toBe("behind");
  });

  it("in edit mode, stacks the words in sized rows", () => {
    const text = "heard that girl is a gold digger";
    view.setEditMode(true);
    view.setLines([{ start_ms: 0, end_ms: 1000, text, words: text.split(" ").map((w) => ({ start_ms: 0, text: w })) }]);
    view.jumpTo(0);
    const line = box.querySelector<HTMLElement>(".lyrics-line.is-stack")!;
    expect(line.querySelectorAll(".lyrics-row").length).toBeGreaterThan(1);
    const words = [...line.querySelectorAll<HTMLElement>(".lyrics-word")];
    expect(words.map((w) => w.textContent)).toEqual(text.split(" "));
    expect(words.find((w) => w.dataset.tier === "xl")?.textContent).toBe("digger");
  });

  it("instagram look: the strongest sung word sits behind the block, cleared on the next line", () => {
    const text = "heard that girl is a gold digger";
    view.setEditMode(true);
    view.setLines([
      { start_ms: 0, end_ms: 1000, text, words: text.split(" ").map((w) => ({ start_ms: 0, text: w })) },
      { start_ms: 1000, end_ms: 2000, text: "next", words: [{ start_ms: 5000, text: "next" }] },
    ]);
    expect(box.dataset.motion).toBe("instagram");
    view.tick(0);
    expect(box.querySelector(".lyrics-ghost")?.textContent).toBe("digger");
    view.tick(1000);
    expect(box.querySelector(".lyrics-ghost")?.textContent).toBe("");
  });

  it("a line keeps the section it started in: calm is plain, a hook echoes its words", () => {
    const text = "heard that girl is a gold digger";
    const words = (at: number) => text.split(" ").map((w) => ({ start_ms: at, text: w }));
    view.setEditMode(true);
    view.setLines([
      { start_ms: 0, end_ms: 1000, text, words: words(0) },
      { start_ms: 1000, end_ms: 2000, text, words: words(1000) },
    ]);
    view.setSection("calm");
    view.tick(0);
    let line = box.querySelector<HTMLElement>(".lyrics-line:not(.is-leaving)")!;
    expect(line.dataset.section).toBe("calm");
    expect(line.querySelector(".is-echo")).toBeNull();
    view.setSection("hook");
    view.tick(1000);
    line = box.querySelector<HTMLElement>(".lyrics-line:not(.is-leaving)")!;
    expect(line.dataset.section).toBe("hook");
    expect(line.querySelectorAll(".is-echo").length).toBe(7);
    expect(line.querySelector<HTMLElement>(".is-echo")?.dataset.text).toBe("heard");
  });

  it("sets the bar's accented word apart when it is sung", () => {
    const text = "you know I came to blow tonight";
    view.setEditMode(true);
    view.setTitle("Blow");
    view.setLines([{ start_ms: 0, end_ms: 3000, text, words: text.split(" ").map((w, i) => ({ start_ms: i * 300, text: w })) }]);
    view.tick(1200);
    expect(box.querySelector(".is-accent")).toBeNull();
    view.tick(1500);
    expect(box.querySelector(".is-accent")?.textContent).toBe("blow");
  });

  it("a hard beat breaks an accent tie towards the earlier word", () => {
    const text = "FIRE BURNING in me";
    view.setEditMode(true);
    view.setLines([{ start_ms: 0, end_ms: 3000, text, words: text.split(" ").map((w, i) => ({ start_ms: i * 300, text: w })) }]);
    view.noteBeat(0.9);
    view.tick(0);
    view.tick(400);
    expect([...box.querySelectorAll(".is-accent")].map((w) => w.textContent)).toEqual(["FIRE"]);
  });

  it("reports an impact when a hammer word lands", () => {
    const song: LyricLine[] = [
      { start_ms: 0, end_ms: 1000, text: "a long opening line here", words: [{ start_ms: 0, text: "opening" }] },
      { start_ms: 1000, end_ms: 2000, text: "Hey now", words: [{ start_ms: 1000, text: "Hey " }, { start_ms: 1200, text: "now" }] },
    ];
    const impacts: number[] = [];
    view.onImpact = (strength) => impacts.push(strength);
    view.setEditMode(true);
    view.setLines(song);
    view.tick(0);
    view.tick(1000);
    gsap.globalTimeline.getChildren(true, true, false).forEach((t) => t.progress(1));
    expect(impacts.length).toBeGreaterThan(0);
  });

  it("renders passed words immediately on a seek", () => {
    view.jumpTo(1500);

    const revealed = box.querySelectorAll<HTMLElement>(".lyrics-line .lyrics-word.is-in");
    expect(revealed).toHaveLength(2);
    expect(box.querySelectorAll(".lyrics-line .lyrics-word")).toHaveLength(3);
    expect(Array.from(revealed, (word) => word.textContent)).toEqual(["hey ", "you "]);
    for (const word of revealed) {
      expect(word.style.opacity).toBe("1");
      expect(gsap.getTweensOf(word)).toHaveLength(0);
    }
    expect(box.querySelector(".lyrics-note.is-visible")).toBeNull();
  });

  it("clears active and leaving lines and their tweens on a seek into a gap", () => {
    view.tick(1000);
    view.tick(5000);
    const previousElements = Array.from(box.querySelectorAll(".lyrics-line, .lyrics-word"));
    view.jumpTo(3500);

    expect(box.querySelector(".lyrics-note.is-visible")).not.toBeNull();
    expect(box.querySelector(".lyrics-line")).toBeNull();
    expect(gsap.getTweensOf(previousElements)).toHaveLength(0);
  });

  it.each([{ empty: null }, { empty: [] }])("shows the idle note when lyrics are cleared ($empty)", ({ empty }) => {
    view.tick(1000);
    view.setLines(empty);

    expect(box.classList.contains("lyrics")).toBe(true);
    const note = box.querySelector("svg.lyrics-note.is-visible");
    expect(note?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(note?.getAttribute("aria-hidden")).toBe("true");
    expect(note?.querySelectorAll("path")).toHaveLength(1);
    expect(box.querySelector(".lyrics-line")).toBeNull();
  });

  it("shows the idle note before the first line", () => {
    view.jumpTo(500);

    expect(box.querySelector(".lyrics-note.is-visible")).not.toBeNull();
    expect(box.querySelector(".lyrics-line")).toBeNull();
  });

  it.each(MOTION_STYLES)("installs measured font sizing for %s", (motion) => {
    Object.defineProperties(box, { clientWidth: { value: 480 }, clientHeight: { value: 128 } });
    view.setMotion(motion);
    view.jumpTo(1000);
    const fitted = box.querySelector<HTMLElement>(motion === "focus" ? ".focus-line" : ".lyrics-line")!;
    expect(view.fontFit.size).toBeGreaterThan(0);
    expect(Number.parseFloat(fitted.style.fontSize)).toBeCloseTo(view.fontFit.size);
  });

  it("refits the current words when the area changes without replacing their nodes", () => {
    let height = 100;
    Object.defineProperties(box, { clientWidth: { value: 320 }, clientHeight: { get: () => height } });
    const measure = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return Number.parseFloat(this.style.fontSize) || 0;
    });
    try {
      view.jumpTo(1500);
      const word = box.querySelector(".lyrics-word.is-in");
      const original = view.fontFit.size;
      height = 220;
      view.refit();
      expect(view.fontFit.size).toBeGreaterThan(original);
      expect(box.querySelector(".lyrics-word.is-in")).toBe(word);
    } finally {
      measure.mockRestore();
    }
  });

  it("tags each line with the entrance style its content triggers", () => {
    const song: LyricLine[] = [
      { start_ms: 0, end_ms: 1000, text: "the opening line of it", words: [{ start_ms: 0, text: "opening" }] },
      {
        start_ms: 1000, end_ms: 2000, text: "an ordinary verse line here",
        words: "an ordinary verse line here".split(" ").map((text) => ({ start_ms: 1000, text })),
      },
    ];
    view.setLines(song);
    view.jumpTo(0);
    expect(box.querySelector<HTMLElement>(".lyrics-line")?.dataset.style).toBe("drop");
    view.jumpTo(1000);
    const line = box.querySelector<HTMLElement>(".lyrics-line")!;
    expect(line.dataset.style).toBe("slide");
    expect(line.style.getPropertyValue("--dir")).toBe("1");
  });

  it("reveals newly due words on each tick", () => {
    view.tick(1000);
    expect(box.querySelectorAll(".lyrics-word.is-in")).toHaveLength(1);

    view.tick(1850);
    expect(box.querySelectorAll(".lyrics-word.is-in")).toHaveLength(3);
  });

  it("staggers words revealed by the same tick", () => {
    view.tick(1850);

    const words = Array.from(box.querySelectorAll<HTMLElement>(".lyrics-word.is-in"));
    const [tween] = gsap.getTweensOf(words);
    tween.totalTime(0.02);
    expect(words.map((word) => Number(word.style.opacity) > 0)).toEqual([true, false, false]);

    tween.totalTime(0.06);
    expect(words.map((word) => Number(word.style.opacity) > 0)).toEqual([true, true, false]);
  });

  it("keeps the old line through its exit tween while rendering the new line", () => {
    view.tick(1000);
    view.tick(5000);

    const leaving = box.querySelector(".lyrics-line.is-leaving");
    expect(leaving).not.toBeNull();
    expect(box.querySelector(".lyrics-line:not(.is-leaving)")?.textContent).toBe("second line");
    const exitTweens = gsap.getTweensOf(leaving);
    expect(exitTweens).toHaveLength(1);
    exitTweens[0].progress(1);
    expect(box.querySelector(".lyrics-line.is-leaving")).toBeNull();
  });

  it("shows the note while a line exits when playback reaches a gap", () => {
    view.tick(1000);
    view.tick(3500);

    expect(box.querySelector(".lyrics-note.is-visible")).not.toBeNull();
    expect(box.querySelector(".lyrics-line.is-leaving")).not.toBeNull();
    expect(box.querySelector(".lyrics-line:not(.is-leaving) .lyrics-word")).toBeNull();
  });

  it("pauses and resumes only this view's tweens", () => {
    const otherBox = document.createElement("div");
    const otherView = new LyricsView(otherBox);
    otherView.setLines(lines);
    try {
      view.tick(1000);
      otherView.tick(1000);
      const [tween] = gsap.getTweensOf(box.querySelector(".lyrics-word.is-in"));
      const [otherTween] = gsap.getTweensOf(otherBox.querySelector(".lyrics-word.is-in"));

      view.pause();
      expect(tween.paused()).toBe(true);
      expect(otherTween.paused()).toBe(false);

      view.resume();
      expect(tween.paused()).toBe(false);
      expect(otherTween.paused()).toBe(false);
    } finally {
      otherView.setLines(null);
    }
  });

  it("only animates opacity when reduced motion is preferred", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
    const reducedBox = document.createElement("div");
    const reducedView = new LyricsView(reducedBox);
    reducedView.setLines(lines);
    try {
      reducedView.tick(1000);
      const word = reducedBox.querySelector<HTMLElement>(".lyrics-word.is-in")!;
      const entrance = gsap.getTweensOf(word)[0];
      expect(entrance.duration()).toBeCloseTo(0.3);
      entrance.progress(1);
      expect(word.style.opacity).toBe("1");
      expect(word.style.transform).toBe("");
      expect(word.style.filter).toBe("");

      reducedView.tick(5000);
      const leaving = reducedBox.querySelector<HTMLElement>(".lyrics-line.is-leaving")!;
      gsap.getTweensOf(leaving)[0].progress(0.5);
      expect(Number(leaving.style.opacity)).toBeLessThan(1);
      expect(leaving.style.transform).toBe("");
      expect(leaving.style.filter).toBe("");
    } finally {
      reducedView.setLines(null);
    }
  });
});

describe("lineLanguage", () => {
  it("keeps English lines English and Turkish lines Turkish", () => {
    expect(lineLanguage("heard that girl is a gold digger", false)).toBe("en");
    expect(lineLanguage("gözlerin", false)).toBe("tr");
    expect(lineLanguage("seninleyim", true)).toBe("tr");
    expect(lineLanguage("seninleyim", false)).toBe("en");
    expect(lineLanguage("oh baby I love you", true)).toBe("en");
  });
});
