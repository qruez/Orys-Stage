import { describe, expect, it } from "vitest";
import type { LyricLine } from "../ipc";
import { songEmphasis } from "./emphasis";
import { isHeavyWord, wordColour } from "./lexicon";

const line = (text: string, start = 0): LyricLine => ({
  start_ms: start,
  end_ms: start + 3000,
  text,
  words: text.split(" ").map((w, i) => ({ start_ms: start + i * 300, text: w })),
});

describe("wordColour", () => {
  it("names the colour of colour words, with Turkish suffixes", () => {
    expect(wordColour("mavi,")).toMatch(/84 156 255/);
    expect(wordColour("Lacivert")).toMatch(/72 104 245/);
    expect(wordColour("maviye")).not.toBeNull();
    expect(wordColour("kırmızı")).toMatch(/255 82 82/);
    expect(wordColour("blue")).not.toBeNull();
  });

  it("leaves look-alike words alone", () => {
    expect(wordColour("sarılmak")).toBeNull();
    expect(wordColour("moral")).toBeNull();
    expect(wordColour("deniz")).toBeNull();
    expect(wordColour("al")).toBeNull();
  });
});

describe("isHeavyWord", () => {
  it("knows heavy words and their suffixed forms", () => {
    for (const w of ["savaş", "Savaşın", "ölüm", "ateşte", "kan", "kanlar", "war", "death"]) {
      expect(isHeavyWord(w), w).toBe(true);
    }
  });

  it("does not take every word that starts the same", () => {
    for (const w of ["kanat", "kanun", "hello", "warm", "warning", "ben", "deniz"]) {
      expect(isHeavyWord(w), w).toBe(false);
    }
  });
});

describe("the wider word pool", () => {
  it("knows words from the new pool, with endings", () => {
    for (const w of ["intikamı", "cellat", "ihtişam", "katliam", "bloodshed", "tyrant", "mezarlıkta", "nightmares"]) {
      expect(isHeavyWord(w), w).toBe(w !== "ihtişam");
    }
    expect(wordColour("bordo")).not.toBeNull();
    expect(wordColour("zümrüt")).not.toBeNull();
    expect(wordColour("Grey")).not.toBeNull();
  });

  it("takes slang and profanity too, uncensored", () => {
    for (const w of ["siktir", "orospu", "fuck", "motherfucker", "bastard", "bullshit"]) expect(isHeavyWord(w), w).toBe(true);
  });

  it("keeps everyday and look-alike words plain", () => {
    for (const w of ["son", "bir", "sevgi", "gece", "rainbow", "bloodline", "karanlıkça", "hello", "silah", "sokak"]) {
      expect(isHeavyWord(w), w).toBe(w === "silah" || w === "sokak");
    }
    for (const w of ["rose", "gold", "altın", "jet", "ash", "kara"]) expect(wordColour(w), w).toBeNull();
  });
});

describe("emphasis with the lexicon", () => {
  it("accents a heavy word even in a plain bar", () => {
    const song = [line("bu şehirde savaş var artık", 0), line("sen git ben kalayım", 4000)];
    expect(song[0].words[songEmphasis(song)[0].pick].text).toBe("savaş");
  });

  it("accents the colour words of 'deniz hala mavi'", () => {
    const song = [line("burda deniz hala mavi, ve geceler hala lacivert", 0), line("sen git ben kalayım", 4000)];
    const pick = songEmphasis(song)[0].pick;
    expect(["mavi,", "lacivert"]).toContain(song[0].words[pick].text);
  });
});
