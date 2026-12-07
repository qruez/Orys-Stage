import { afterEach, describe, expect, it, vi } from "vitest";
import type { LyricLine } from "../ipc";
import { LyricsView } from "./lyrics";
import { posterLayout } from "./poster";

const sample = ["Cut", "that", "skinny", "piece", "into", "it"];

describe("posterLayout", () => {
  it("chooses a seeded short box and the longest remaining content word for the outline", () => {
    const layout = posterLayout(sample, 1);
    expect(layout).toEqual(posterLayout(sample, 1));
    expect(layout.roles).toEqual(["fill", "box", "hollow", "fill", "serif", "fill"]);
    expect(posterLayout(sample, 0).roles[0]).toBe("box");
    expect(layout.rows.find((row) => row.includes(4))).toContain(5);
  });

  it("places a short final content word in the bar and can add a short tail row", () => {
    const side = posterLayout(["you", "talking", "money", "need", "hearing", "baby"], 4);
    expect(side.side).toEqual({ word: 5 });
    expect(side.rows).toHaveLength(3);
    expect(side.rows.flat()).toEqual([0, 1, 2, 3, 4]);
    const tail = posterLayout(["underneath", "something", "man", "I", "love", "my", "ah"], 4);
    expect(tail.side).toBeNull();
    expect(tail.rows.at(-1)).toEqual([2, 3, 4, 5, 6]);
    expect(tail.roles.slice(2)).toEqual(["tail", "tail", "tail", "tail", "tail"]);
    expect(posterLayout(["Extraordinary", "end"], 0).filler).toBe(1);
  });

  it("preserves singing order for empty, single, multilingual and connector-only lines", () => {
    for (const words of [[], ["夜"], ["مرحبا", "世界", "夜に駆ける"], ["with", "the", "and", "of"]]) {
      const layout = posterLayout(words, 1);
      expect(layout.rows.flat()).toEqual(words.map((_, i) => i));
    }
    expect(posterLayout(["with", "the"], 1).roles).toEqual(["serif", "serif"]);
  });
});

describe("Poster playback", () => {
  const lines: LyricLine[] = [
    { text: sample.join(" "), start_ms: 0, end_ms: 2400, words: sample.map((text, i) => ({ text, start_ms: i * 400 })) },
    { text: "مرحبا 世界", start_ms: 2400, end_ms: 3200, words: [
      { text: "مرحبا", start_ms: 2400 }, { text: "世界", start_ms: 2800 },
    ] },
  ];
  let box: HTMLElement;
  let view: LyricsView;
  const ink = (i: number) => box.querySelector<HTMLElement>(`.is-poster:not(.poster-exit) [data-i="${i}"] .poster-ink`)!;

  function start(reduced = false) {
    vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
    box = document.body.appendChild(document.createElement("div"));
    view = new LyricsView(box);
    view.setMotion("poster");
    view.setLines(lines);
  }

  afterEach(() => {
    view.setLines(null);
    box.remove();
    vi.unstubAllGlobals();
  });

  it("reveals each word at its time and leaves a visual ghost on the next line", () => {
    start();
    view.tick(170);
    expect(ink(0).style.opacity).toBe("1");
    expect(ink(1).style.opacity).toBe("0");
    view.tick(950);
    expect(ink(2).parentElement!.classList.contains("hollow")).toBe(true);
    expect(Number(ink(2).style.opacity)).toBeGreaterThan(0);
    const poster = box.querySelector(".is-poster")!;
    view.tick(2500);
    expect(poster.isConnected).toBe(false);
    expect(box.querySelector('.poster-exit[aria-hidden="true"]')).not.toBeNull();
    expect(ink(0).textContent).toBe("مرحبا");
    expect(ink(0).parentElement!.dir).toBe("auto");
  });

  it("grows the bar one step per sung word", () => {
    start();
    view.tick(170);
    const fill = box.querySelector<HTMLElement>(".is-poster:not(.poster-exit) .poster-bar-fill")!;
    const grown = () => {
      const [x, y = x] = fill.style.scale.split(" ");
      return Number.parseFloat(y);
    };
    expect(grown()).toBeCloseTo(1 / 6);
    view.tick(1000);
    expect(grown()).toBeCloseTo(3 / 6);
    view.tick(2300);
    expect(grown()).toBeCloseTo(1);
  });

  it("seeks immediately and uses opacity-only entrances in reduced motion", () => {
    start(true);
    view.jumpTo(800);
    expect(ink(2).style.opacity).toBe("1");
    expect(ink(3).style.opacity).toBe("0");
    expect(ink(2).style.translate).toBe("");
    expect(box.querySelector(".poster-trail")).toBeNull();
    view.tick(2400);
    expect(box.querySelector(".poster-exit")).toBeNull();
  });
});
