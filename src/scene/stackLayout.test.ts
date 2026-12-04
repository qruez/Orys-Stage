import { describe, expect, it } from "vitest";
import { stackLayout } from "./stackLayout";

const words = (text: string) => text.split(" ");
const flat = (rows: ReturnType<typeof stackLayout>) => rows.flatMap((row) => row.words);

describe("stackLayout", () => {
  it("returns no rows for no words", () => {
    expect(stackLayout([], 3)).toEqual([]);
  });

  it("keeps every word exactly once, in reading order", () => {
    const line = words("I've been thinking about you all night long in the city lights");
    for (const seed of [0, 1, 7, 42]) {
      expect(flat(stackLayout(line, seed)).map((w) => w.i)).toEqual(line.map((_, i) => i));
    }
  });

  it("makes the longest real word the single hero, alone on its row", () => {
    const rows = stackLayout(words("heard that girl is a gold digger"), 5);
    const heroes = flat(rows).filter((w) => w.tier === "xl");
    expect(heroes.map((w) => w.i)).toEqual([6]);
    const heroRow = rows.find((row) => row.words.some((w) => w.tier === "xl"))!;
    expect(heroRow.words.filter((w) => w.tier !== "s" && w.tier !== "xl")).toEqual([]);
  });

  it("shrinks connecting words and keeps them with the word they lead into", () => {
    const rows = stackLayout(words("bu gece sonsuza kadar"), 2);
    const small = flat(rows).find((w) => w.i === 0)!;
    expect(small.tier).toBe("s");
    const row = rows.find((r) => r.words.some((w) => w.i === 0))!;
    expect(row.words.map((w) => w.i)).toContain(1);
  });

  it("varies size: long words are large, short ones medium", () => {
    const tiers = flat(stackLayout(words("running wild tonight forever"), 1)).map((w) => w.tier);
    expect(tiers).toEqual(["xl", "m", "l", "l"]);
  });

  it("never gives two words in a row the same entrance", () => {
    for (let seed = 0; seed < 30; seed++) {
      const list = flat(stackLayout(words("we were young and wild and free under the burning summer sky tonight"), seed));
      for (let k = 1; k < list.length; k++) expect(list[k].entrance).not.toBe(list[k - 1].entrance);
    }
  });

  it("the hero always hits hard", () => {
    for (let seed = 0; seed < 10; seed++) {
      const hero = flat(stackLayout(words("never let me go tonight"), seed)).find((w) => w.tier === "xl")!;
      expect(["slam", "zoom"]).toContain(hero.entrance);
    }
  });

  it("alternates row alignment", () => {
    const rows = stackLayout(words("one two three four five six seven eight nine ten"), 4);
    for (let k = 1; k < rows.length; k++) expect(rows[k].align).not.toBe(rows[k - 1].align);
  });

  it("is deterministic per seed and differs between seeds", () => {
    const line = words("all the lights are calling me home again");
    expect(stackLayout(line, 9)).toEqual(stackLayout(line, 9));
    const entrances = (seed: number) => flat(stackLayout(line, seed)).map((w) => w.entrance).join();
    expect(new Set([1, 2, 3, 4, 5].map(entrances)).size).toBeGreaterThan(1);
  });
});
