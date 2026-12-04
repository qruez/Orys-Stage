import { core } from "./stackLayout";
import pool from "./lexiconData.json";

/**
 * Words that deserve a set-apart look whatever the song's rhythm says: colours show in
 * their own colour (not the album cover's tint), and heavy words ("savaş", "ölüm") are
 * always strong accent candidates. The vocabulary is `lexiconData.json` (whole words, not
 * prefixes). A word matches itself, or a Turkish word plus a plausible suffix chain, or an
 * English word plus a plural; so "kanat" is not "kan" and "warm" is not "war".
 */

/** Words too common or too loose to force an accent, even when a high group lists them. */
const NEVER_HEAVY = new Set([
  "son", "af", "din", "rab", "kin", "öç", "yas", "gerçek", "hakikat", "güven", "rahat", "rahatlık", "mutlu", "ferah",
  "harika", "şahane", "muhteşem", "gülmek", "gülüş", "iyimser", "sessizlik", "gizli", "gizem", "unutmak", "yalnız",
  "terk", "ayrılmak", "ağlamak", "kırılmak", "zorbalık", "meydan", "millet", "ulus", "bayrak",
  "con", "free", "lost", "missing", "alone", "empty", "cry", "crying", "hurt", "hurting", "broken", "trust", "truth",
  "honesty", "control", "command", "strong", "power", "pride", "hidden", "secret", "fake", "false", "doubt", "suspect",
  "calm", "comfort", "relief", "laugh", "smile", "happy", "pleasure", "rescue", "mask", "masked", "cheat", "cheating",
  "lord", "grace", "dark", "dead", "alive", "mercy", "fight", "fighting", "hero", "brave", "honor", "glory",
]);

const lower = (w: string) => w.toLocaleLowerCase("tr");

/** Every word of the legacy lists stays heavy; the high groups add the rest plus the slang group, minus the loose words. */
const HEAVY_WORDS: ReadonlySet<string> = (() => {
  const set = new Set<string>();
  const context = new Set([...pool.context_required_examples.tr, ...pool.context_required_examples.en].map(lower));
  for (const word of [...pool.legacy_heavy.tr, ...pool.legacy_heavy.en]) set.add(lower(word));
  for (const group of pool.semantic_groups) {
    if (group.priority !== "high" && group.priority !== "optional_explicit") continue;
    for (const word of [...group.tr, ...group.en].map(lower)) {
      if (word.length >= 3 && !NEVER_HEAVY.has(word) && !context.has(word)) set.add(word);
    }
  }
  return set;
})();

/** The first colours, with the hues they were tuned to; the file only adds more. */
const LEGACY_COLOURS: [string[], string][] = [
  [["kırmızı", "kızıl", "red", "crimson", "scarlet"], "rgb(255 82 82)"],
  [["lacivert", "navy", "indigo"], "rgb(72 104 245)"],
  [["mavi", "blue"], "rgb(84 156 255)"],
  [["turkuaz", "teal", "turquoise", "cyan"], "rgb(64 224 214)"],
  [["yeşil", "green"], "rgb(84 214 128)"],
  [["sarı", "yellow"], "rgb(255 214 74)"],
  [["turuncu", "orange"], "rgb(255 150 56)"],
  [["pembe", "pink"], "rgb(255 128 196)"],
  [["mor", "purple", "violet"], "rgb(172 112 255)"],
  [["gümüş", "silver"], "rgb(204 212 226)"],
  [["beyaz", "white"], "rgb(244 248 255)"],
];

/** Ambiguous colour words that are still unmistakable colours; the rest of "contextual" stays plain. */
const SAFE_CONTEXTUAL = new Set([
  "zümrüt", "emerald", "safir", "sapphire", "kobalt", "cobalt", "lavanta", "lavender", "menekşe", "amethyst",
  "firuze", "ruby", "maroon", "burgundy",
]);

const COLOUR_WORDS: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const [words, css] of LEGACY_COLOURS) for (const w of words) map.set(w, css);
  for (const colour of pool.colour_palette) {
    for (const lang of [colour.tr, colour.en]) {
      for (const w of lang.direct) if (!map.has(lower(w))) map.set(lower(w), colour.css);
      for (const w of lang.contextual) {
        if (SAFE_CONTEXTUAL.has(lower(w)) && !map.has(lower(w))) map.set(lower(w), colour.css);
      }
    }
  }
  return map;
})();

/** Stems that look like a colour word but are not ("sarıl" = hug, "morg", "morali"). */
const NOT_COLOUR = /^(sarıl|sarım|morg|moral|morfin)/u;

/**
 * Suffixes a Turkish noun may take after a stem: plural, possessive, case, "-ki", a chain of at
 * most three. The vowel harmony is not checked, which is fine: only a few letters follow.
 */
const TR_SUFFIX = /^(?:l[ae]r|[ıiuü]m|[ıiuü]n|[ıiuü]z|s[ıiuü]|n[ıiuü]n|n[ıiuü]|y[ıiuü]|[ıiuü]|[ae]|y[ae]|n[ae]|[dt][ae]n|[dt][ae]|n[dt][ae]n|n[dt][ae]|l[ae]|yl[ae]|ki|[dt][ıiuü]r|[ıiuü]yor)+$/u;

/** True when `word` is `stem` plus an allowed ending. Short stems only take a plural. */
function isForm(word: string, stem: string): boolean {
  if (word === stem) return true;
  if (!word.startsWith(stem)) return false;
  const rest = word.slice(stem.length);
  if (stem.length <= 3) return /^(?:l[ae]r|s)$/u.test(rest);
  // English plural, or a Turkish ending on a word that does not already end in one.
  return /^(?:s|es)$/u.test(rest) || (rest.length <= 6 && TR_SUFFIX.test(rest));
}

function lookup<T>(word: string, source: ReadonlySet<string> | ReadonlyMap<string, T>): string | null {
  if (source.has(word)) return word;
  // Cut one letter at a time: at most six letters of ending are tried.
  for (let cut = 1; cut <= 6 && word.length - cut >= 3; cut++) {
    const stem = word.slice(0, word.length - cut);
    if (source.has(stem) && isForm(word, stem)) return stem;
  }
  return null;
}

/** Songs repeat words a lot; every distinct word is looked up once. */
const colourCache = new Map<string, string | null>();
const heavyCache = new Map<string, boolean>();

/** The colour a word is named after, as a CSS colour, or null. */
export function wordColour(text: string): string | null {
  const c = core(text);
  if (c.length < 3 || NOT_COLOUR.test(c)) return null;
  let hit = colourCache.get(c);
  if (hit === undefined) {
    const stem = lookup(c, COLOUR_WORDS);
    hit = stem ? (COLOUR_WORDS.get(stem) ?? null) : null;
    colourCache.set(c, hit);
  }
  return hit;
}

/** A word that carries weight on its own: war, death, blood... */
export function isHeavyWord(text: string): boolean {
  const c = core(text);
  if (c.length < 2) return false;
  let hit = heavyCache.get(c);
  if (hit === undefined) {
    hit = lookup(c, HEAVY_WORDS) !== null;
    heavyCache.set(c, hit);
  }
  return hit;
}
