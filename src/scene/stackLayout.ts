/**
 * Stacked kinetic lyrics, like a music-edit caption: one line becomes several rows of words
 * at different sizes, and every word arrives from its own place with its own move.
 * Pure: words in, rows out. LyricsView turns the result into DOM and GSAP tweens.
 */

export type Tier = "s" | "m" | "l" | "xl";
export type Entrance = "slam" | "rise" | "swingL" | "swingR" | "slideL" | "slideR" | "zoom" | "drop";
export type Align = "start" | "center" | "end";

export interface StackWord {
  /** Index in the line's word list. */
  i: number;
  tier: Tier;
  entrance: Entrance;
}

export interface StackRow {
  words: StackWord[];
  align: Align;
}

/** Short connecting words in English and Turkish: they ride small next to the word they lead into. */
const SMALL_WORDS = new Set([
  "a", "an", "the", "to", "of", "in", "on", "at", "by", "for", "and", "or", "but", "is", "it", "i", "im", "my",
  "me", "we", "you", "your", "with", "that", "this", "be", "so", "oh", "yeah", "up", "ve", "bir", "bu", "şu",
  "o", "ne", "da", "de", "ki", "mi", "mı", "mu", "mü", "ben", "sen", "biz", "ile", "gibi", "her", "çok",
]);

const UNITS: Record<Tier, number> = { s: 1, m: 2, l: 3, xl: 4 };
const ROW_BUDGET = 4;
const POOL: Entrance[] = ["slideL", "rise", "swingR", "drop", "slideR", "zoom", "swingL", "slam"];
const ALIGNS: Align[] = ["start", "end", "center"];

export function core(word: string): string {
  return word.toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]/gu, "");
}

export function isSmall(word: string): boolean {
  const c = core(word);
  return c.length <= 1 || SMALL_WORDS.has(c);
}

/** Small deterministic PRNG so a line always gets the same choreography. */
function rng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a ^= a << 13;
    a >>>= 0;
    a ^= a >>> 17;
    a ^= a << 5;
    a >>>= 0;
    return a / 4294967296;
  };
}

/** `accent` is the bar's emphasised word (src/scene/emphasis.ts); it becomes the hero. */
export function stackLayout(words: string[], seed: number, accent = -1): StackRow[] {
  if (words.length === 0) return [];
  const random = rng(seed + 1);

  // Sizes: the accent (else the longest real word) is the hero, long words are large,
  // connectors are small.
  let hero = accent >= 0 && accent < words.length ? accent : -1;
  if (hero === -1) {
    words.forEach((word, i) => {
      if (isSmall(word)) return;
      if (hero === -1 || core(word).length > core(words[hero]).length) hero = i;
    });
  }
  const tiers: Tier[] = words.map((word, i) => {
    if (i === hero) return "xl";
    if (isSmall(word)) return "s";
    return core(word).length >= 6 ? "l" : "m";
  });

  // Rows: a small word joins the word after it; the hero gets a row of its own.
  const rows: number[][] = [];
  let row: number[] = [];
  let units = 0;
  const flush = () => {
    if (row.length > 0) rows.push(row);
    row = [];
    units = 0;
  };
  for (let i = 0; i < words.length; i++) {
    const tier = tiers[i];
    const leadsIn = tier === "s" && i + 1 < words.length;
    const cost = UNITS[tier] + (leadsIn ? UNITS[tiers[i + 1]] : 0);
    const heroRow = tier === "xl" || (leadsIn && tiers[i + 1] === "xl");
    if (heroRow || units + cost > ROW_BUDGET || row.some((j) => tiers[j] === "xl")) flush();
    row.push(i);
    units += UNITS[tier];
    if (leadsIn) {
      row.push(++i);
      units += UNITS[tiers[i]];
    }
    if (heroRow) flush();
  }
  flush();

  // Entrances: walk a shuffled pool; the hero always hits hard; no move repeats back to back.
  const pool = [...POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const alignOffset = Math.floor(random() * ALIGNS.length);
  let previous: Entrance | null = null;
  let cursor = 0;
  return rows.map((indices, r) => ({
    align: ALIGNS[(r + alignOffset) % ALIGNS.length],
    words: indices.map((i) => {
      let entrance: Entrance;
      if (tiers[i] === "xl") {
        entrance = seed % 2 === 0 ? "slam" : "zoom";
        if (entrance === previous) entrance = entrance === "slam" ? "zoom" : "slam";
      } else {
        entrance = pool[cursor++ % pool.length];
        if (entrance === previous) entrance = pool[cursor++ % pool.length];
      }
      previous = entrance;
      return { i, tier: tiers[i], entrance };
    }),
  }));
}
