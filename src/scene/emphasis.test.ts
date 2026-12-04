import { describe, expect, it } from "vitest";
import type { LyricLine } from "../ipc";
import { songEmphasis } from "./emphasis";

/** A bar whose words start `gaps` ms apart (default 300). */
function bar(start: number, text: string, opts: { gaps?: number[]; timed?: boolean; end?: number } = {}): LyricLine {
  let t = start;
  const words = text.split(" ").map((w, i) => {
    const word = { start_ms: t, text: w };
    t += opts.gaps?.[i] ?? 300;
    return word;
  });
  return { start_ms: start, end_ms: opts.end ?? t, text, words, word_timed: opts.timed ?? false };
}

const picked = (lines: LyricLine[], title = "") =>
  songEmphasis(lines, title).map((e, i) => (e.pick >= 0 ? lines[i].words[e.pick].text : null));

describe("songEmphasis", () => {
  it("picks the word the singer holds, with real word times", () => {
    const lines = [bar(0, "put a big smile on my face", { timed: true, gaps: [300, 300, 300, 1400, 300, 300, 300] })];
    expect(picked(lines)).toEqual(["smile"]);
  });

  it("ignores guessed word times", () => {
    const lines = [bar(0, "walking down the street tonight", { gaps: [300, 2000, 300, 300, 300] })];
    expect(picked(lines)[0]).not.toBe("down");
  });

  it("gives the accent to the song title", () => {
    const lines = [bar(0, "you know I came to blow tonight"), bar(3000, "dirt and glitter cover the floor")];
    expect(picked(lines, "Blow")[0]).toBe("blow");
  });

  it("marks shouted and stretched words", () => {
    const lines = [bar(0, "I said NEVER again my friend"), bar(5000, "this is sooo good for us")];
    expect(picked(lines)).toEqual(["NEVER", "sooo"]);
  });

  it("can pick the first word of the song", () => {
    const lines = [bar(4000, "Tonight we're taking names")];
    expect(picked(lines)[0]).toBe("Tonight");
  });

  it("prefers rhyming bar ends", () => {
    const lines = [bar(0, "we were running through the night"), bar(2000, "holding on with all our might")];
    expect(picked(lines)).toEqual(["night", "might"]);
  });

  it("never picks connectors or bracketed ad-libs", () => {
    const lines = [bar(0, "and the (YEAH YEAH) is the"), bar(4000, "ben de bir ve")];
    const out = songEmphasis(lines);
    expect(out[0].pick === -1 || !["(YEAH", "YEAH)"].includes(lines[0].words[out[0].pick].text)).toBe(true);
    expect(out[1].pick).toBe(-1);
  });

  it("works on Turkish words", () => {
    const lines = [bar(0, "gözlerinde kayboldum yine bu gece"), bar(2500, "kalbimde bir yara gibi bu gece")];
    const out = picked(lines);
    expect(out.every((w) => w === null || !["bir", "bu", "gibi"].includes(w))).toBe(true);
  });

  it("leaves a tie for the beat to break", () => {
    const lines = [bar(0, "FIRE BURNING in me")];
    const [e] = songEmphasis(lines);
    expect(e.pick).toBeGreaterThanOrEqual(0);
    expect(e.runnerUp).toBeGreaterThanOrEqual(0);
  });

  it("is fast enough for a long song", () => {
    const lines = Array.from({ length: 120 }, (_, i) => bar(i * 3000, "these are the words of a long long song line"));
    const t = performance.now();
    songEmphasis(lines, "long song");
    expect(performance.now() - t).toBeLessThan(30);
  });
});
