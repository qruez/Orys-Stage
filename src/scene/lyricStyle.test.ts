import { describe, expect, it } from "vitest";
import type { LyricLine } from "../ipc";
import { classifyLine } from "./lyricStyle";

function lines(...texts: string[]): LyricLine[] {
  return texts.map((text, i) => ({
    start_ms: i * 1000,
    end_ms: (i + 1) * 1000,
    text,
    words: text.split(" ").filter(Boolean).map((t) => ({ start_ms: i * 1000, text: t })),
  }));
}

describe("classifyLine", () => {
  it("drops in the very first line", () => {
    expect(classifyLine(lines("they wishin on me yeah", "next one here please"), 0).style).toBe("drop");
  });

  it("drops in the first line after an instrumental gap", () => {
    expect(classifyLine(lines("one two three four five", "", "back again with the verse"), 2).style).toBe("drop");
  });

  it("glows a line the song already sang (chorus)", () => {
    const song = lines("God's plan, God's plan now", "a verse line goes here", "Gods plan gods plan now!");
    expect(classifyLine(song, 2).style).toBe("chorus");
  });

  it("whispers an ad-lib in parentheses", () => {
    expect(classifyLine(lines("a long opening line here", "(yeah, yeah)"), 1).style).toBe("whisper");
  });

  it("punches a short line", () => {
    expect(classifyLine(lines("a long opening line here", "Hey now"), 1).style).toBe("punch");
  });

  it("punches a shouted line", () => {
    expect(classifyLine(lines("a long opening line here", "we are going all the way!"), 1).style).toBe("punch");
  });

  it("slides an ordinary line, alternating sides", () => {
    const song = lines("first line of the song", "an ordinary verse line here", "another ordinary verse line");
    const a = classifyLine(song, 1);
    const b = classifyLine(song, 2);
    expect(a.style).toBe("slide");
    expect(b.style).toBe("slide");
    expect(a.dir).toBe(-b.dir);
  });

  it("treats Turkish case-insensitively when spotting a chorus", () => {
    const song = lines("İstanbul geceleri ışıl ışıl", "araya bir satır girdi", "istanbul geceleri ışıl ışıl");
    expect(classifyLine(song, 2).style).toBe("chorus");
  });
});

describe("classifyLine in edit mode (depth scenes)", () => {
  const opts = { edit: true };
  it("launches the first line from below, in front", () => {
    const s = classifyLine(lines("they wishin on me yeah", "next one here please"), 0, opts);
    expect(s).toMatchObject({ style: "launch", depth: "front" });
  });
  it("collides a chorus line in front", () => {
    const song = lines("God's plan, God's plan now", "a verse line goes here", "Gods plan gods plan now!");
    expect(classifyLine(song, 2, opts)).toMatchObject({ style: "collide", depth: "front" });
  });
  it("hammers a short or shouted line in front", () => {
    expect(classifyLine(lines("a long opening line here", "Hey now"), 1, opts)).toMatchObject({ style: "hammer", depth: "front" });
  });
  it("hangs an ordinary line behind the figure", () => {
    const song = lines("first line of the song", "an ordinary verse line here");
    expect(classifyLine(song, 1, opts)).toMatchObject({ style: "hang", depth: "behind" });
  });
  it("keeps a long line in front so the figure never hides most of it", () => {
    const song = lines("first line of the song", "an ordinary verse line here that goes on and on for a while");
    expect(classifyLine(song, 1, opts).depth).toBe("front");
  });
  it("whispers an ad-lib behind the figure", () => {
    expect(classifyLine(lines("a long opening line here", "(yeah, yeah)"), 1, opts)).toMatchObject({ style: "whisper", depth: "behind" });
  });
  it("leaves the classic styles in front outside edit mode", () => {
    expect(classifyLine(lines("first line of the song", "an ordinary verse line here"), 1).depth).toBe("front");
  });
});
