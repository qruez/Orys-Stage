import { describe, expect, it, vi } from "vitest";
import type { TimedLyricLine } from "./motionStyle";
import { Reel, reelOffset, reelSlot, stickerFor } from "./reel";

const line: TimedLyricLine = {
  index: 0,
  text: "open the door",
  words: ["open", "the", "door"],
  timing: [
    { i: 0, start: 0, end: 500 },
    { i: 1, start: 500, end: 1000 },
    { i: 2, start: 1000, end: 1500 },
  ],
  lang: "en",
};

const next: TimedLyricLine = { index: 1, text: "hello", words: ["hello"], timing: [{ i: 0, start: 2000, end: 2400 }], lang: "en" };

function make(reduced = false) {
  const track = vi.fn();
  const reel = new Reel(document, line, next, reduced, track);
  document.body.append(reel.element);
  const cells = () => [...reel.element.querySelectorAll<HTMLElement>(".reel-cell")];
  return { reel, track, cells };
}

describe("reelSlot", () => {
  it("draws the sung word large, the previous word dim above, and the next word peeking below", () => {
    expect(reelSlot(1, 1)).toEqual({ scale: "1 1", opacity: 1 });
    expect(reelSlot(0, 1)).toEqual({ scale: "0.36 0.36", opacity: 0.4 });
    expect(reelSlot(2, 1)).toEqual({ scale: "0.36 0.36", opacity: 0.7 });
  });

  it("hides words that are more than one slot away", () => {
    expect(reelSlot(3, 1).opacity).toBe(0);
    expect(reelSlot(-1, 1).opacity).toBe(0);
  });
});

describe("reelOffset", () => {
  it("moves the column so the sung word sits in the middle slot", () => {
    expect(reelOffset(0)).toBe(1);
    expect(reelOffset(2)).toBe(-1);
  });
});

describe("stickerFor", () => {
  it("returns a sticker only for matching words, ignoring case and punctuation", () => {
    expect(stickerFor("Open,", "en")).toBe("🔓");
    expect(stickerFor("göster", "tr")).toBe("👁");
    expect(stickerFor("the", "en")).toBeUndefined();
  });
});

describe("Reel", () => {
  it("puts the next line's first word in the bottom slot and gives stickers only to matching words", () => {
    const { cells } = make();
    expect(cells()).toHaveLength(4);
    expect(cells()[3].querySelector(".reel-glyph")?.textContent).toBe("hello");
    expect(cells()[0].querySelector(".reel-sticker")?.textContent).toBe("🔓");
    expect(cells()[1].querySelector(".reel-sticker")).toBeNull();
  });

  it("gives each trailing copy of a rolling word its own width, tilt and shift", () => {
    const { reel, track, cells } = make();
    reel.progress(600);
    const timeline = track.mock.calls.at(-1)![0] as { progress(value: number): unknown };
    timeline.progress(0);
    const ghosts = [...cells()[1].querySelectorAll<HTMLElement>(".reel-ghost")];
    expect(ghosts).toHaveLength(3);
    const widths = new Set(ghosts.map((ghost) => ghost.style.scale.split(" ")[0]));
    expect(widths.size).toBe(3);
  });

  it("blurs the three slot words during the roll and clears the blur and will-change after it", () => {
    const { reel, track, cells } = make();
    reel.progress(600);
    const timeline = track.mock.calls.at(-1)![0] as { progress(value: number): unknown };
    timeline.progress(0);
    const rows = [0, 1, 2].map((i) => cells()[i].querySelector<HTMLElement>(".reel-row")!);
    expect(rows.every((row) => row.style.willChange === "filter")).toBe(true);
    expect(rows.every((row) => row.style.filter === "blur(7px)")).toBe(true);
    timeline.progress(1);
    expect(rows.every((row) => row.style.willChange === "")).toBe(true);
    expect(rows.every((row) => row.style.filter === "" || row.style.filter === "blur(0px)")).toBe(true);
  });

  it("skips the roll, the ghosts and the blur under reduced motion", () => {
    const { reel, track, cells } = make(true);
    reel.progress(600);
    expect(cells()[1].querySelectorAll(".reel-ghost")).toHaveLength(0);
    const row = cells()[1].querySelector<HTMLElement>(".reel-row")!;
    expect(row.style.filter).toBe("");
    expect(row.style.willChange).toBe("");
    expect(track).toHaveBeenCalled();
  });

  it("drops the accent block on the sung word when it is emphasised", () => {
    const { reel, cells } = make();
    reel.progress(600, true, (index) => index === 1);
    expect(cells()[1].dataset.accent).toBe("");
    expect(cells()[1].dataset.current).toBe("");
    expect(cells()[0].dataset.accent).toBeUndefined();
    // jsdom reports the uniform scale "1 1" as "1".
    expect(["1", "1 1"]).toContain(cells()[1].querySelector<HTMLElement>(".reel-block")!.style.scale);
  });
});
