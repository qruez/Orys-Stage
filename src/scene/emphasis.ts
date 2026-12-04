import type { LyricLine } from "../ipc";
import { isHeavyWord, wordColour } from "./lexicon";
import { core, isSmall } from "./stackLayout";

/**
 * Finds the one word per bar a lyric editor would set apart (italic serif, brighter).
 * Several weak signals vote together; no single rule decides:
 *
 * - held: the singer stretches the word (only with real word times, see `word_timed`)
 * - stretched spelling: "sooo", "yeahhh"
 * - shouted: written in capitals, or ends with "!"
 * - title: the word is in the song title
 * - hook: the word keeps coming back in the song (chorus words)
 * - rhyme: the bar's last word, more if it rhymes with a neighbouring bar
 * - opener: the first word after a pause, or of the song
 * - weight: long words carry more meaning than short ones
 * - heavy: war, death, blood... always strong candidates (src/scene/lexicon.ts)
 * - colour: a colour word ("mavi") is set apart in its own colour
 * - ad-libs in brackets never win; connectors ("the", "ve", "bir") never count
 *
 * Everything runs once per song when the lyrics arrive, so playback pays nothing.
 * When the two best words are close, `runnerUp` lets the music break the tie live: a hard
 * beat on the earlier of the two hands it the emphasis.
 */
export interface LineEmphasis {
  /** Word index to set apart, or -1 when nothing stands out enough. */
  pick: number;
  /** A near tie with `pick`, or -1. */
  runnerUp: number;
}

export const NONE: LineEmphasis = { pick: -1, runnerUp: -1 };

/** Below this, the bar has no clear accent and stays plain (emphasis everywhere is none). */
const MIN_SCORE = 1.1;
/** Two scores this close are a tie for the beat to break. */
const TIE = 0.35;
/** A gap this long before a bar makes its first word an opener. */
const PAUSE_MS = 1800;

const W = {
  held: 1.4,
  stretched: 0.9,
  shouted: 1.0,
  exclaim: 0.7,
  title: 1.1,
  hook: 0.35,
  last: 0.5,
  rhyme: 0.6,
  // An opener alone never wins (below MIN_SCORE); it tips a word that also has weight.
  opener: 0.8,
  songOpener: 0.15,
  long: 0.25,
  // Either alone clears MIN_SCORE: these are words a listener expects to be stressed.
  heavy: 1.3,
  colour: 1.2,
  adlib: -2,
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Last content word of a bar, for rhyme checks. */
function lastContent(line: LyricLine | undefined): string {
  if (!line) return "";
  for (let i = line.words.length - 1; i >= 0; i--) {
    if (!isSmall(line.words[i].text)) return core(line.words[i].text);
  }
  return "";
}

function rhymes(a: string, b: string): boolean {
  if (a.length < 3 || b.length < 3 || a === b) return false;
  return a.slice(-2) === b.slice(-2);
}

/** Scores every word of one bar. Exported for tests and tuning. */
export function scoreLine(lines: LyricLine[], index: number, counts: Map<string, number>, title: Set<string>): number[] {
  const line = lines[index];
  const words = line.words;
  const held = words.map((w, i) => (words[i + 1]?.start_ms ?? line.end_ms) - w.start_ms);
  const typical = median(held.slice(0, -1).filter((ms) => ms > 0)) || median(held) || 1;
  const prev = lines[index - 1];
  const opensSection = !prev || prev.text === "" || line.start_ms - prev.end_ms >= PAUSE_MS ||
    (prev.words.length > 0 && line.start_ms - prev.words[prev.words.length - 1].start_ms >= PAUSE_MS * 1.5);
  const firstContent = words.findIndex((w) => !isSmall(w.text));
  let lastIndex = -1;
  for (let i = words.length - 1; i >= 0; i--) if (!isSmall(words[i].text)) { lastIndex = i; break; }
  const neighbourEnds = [lastContent(lines[index - 1]), lastContent(lines[index + 1])];

  return words.map((word, i) => {
    const raw = word.text;
    const c = core(raw);
    if (!c || isSmall(raw)) return -Infinity;
    let s = 0;
    if (line.word_timed) {
      // The last word's hold runs to the next bar, so it counts for less.
      const ratio = (i === words.length - 1 ? Math.min(held[i], typical * 2.5) : held[i]) / typical;
      s += W.held * clamp(Math.log2(ratio), 0, 2);
    }
    if (/(\p{L})\1\1/u.test(c)) s += W.stretched;
    const letters = raw.replace(/[^\p{L}]/gu, "");
    if (letters.length >= 2 && letters === letters.toLocaleUpperCase("tr") && letters !== letters.toLocaleLowerCase("tr")) {
      s += W.shouted;
    }
    if (/!/.test(raw)) s += W.exclaim;
    if (isHeavyWord(raw)) s += W.heavy;
    if (wordColour(raw)) s += W.colour;
    if (title.has(c)) s += W.title;
    const seen = counts.get(c) ?? 0;
    if (seen >= 3) s += W.hook * Math.min(3, Math.log2(seen));
    if (i === lastIndex) {
      s += W.last;
      if (neighbourEnds.some((end) => rhymes(c, end))) s += W.rhyme;
    }
    if (i === firstContent && opensSection) s += index === firstSung(lines) ? W.opener + W.songOpener : W.opener;
    s += W.long * clamp(c.length - 4, 0, 4) / 2;
    if (/^[([]|[)\]]$/.test(raw.trim())) s += W.adlib;
    return s;
  });
}

function firstSung(lines: LyricLine[]): number {
  return lines.findIndex((line) => line.text !== "");
}

/** Brackets in a line mark ad-libs; words inside them inherit the bracket. */
function markAdlibs(line: LyricLine): LyricLine {
  let open = false;
  let changed = false;
  const words = line.words.map((w) => {
    const startsOpen = /[([]/.test(w.text);
    const inside = open || startsOpen;
    if (/[)\]]/.test(w.text)) open = false;
    else if (startsOpen) open = true;
    if (inside && !/^[([]|[)\]]$/.test(w.text.trim())) {
      changed = true;
      return { ...w, text: `(${w.text})` };
    }
    return w;
  });
  return changed ? { ...line, words } : line;
}

/** Picks the accent of every bar of a song. */
export function songEmphasis(input: LyricLine[], title = ""): LineEmphasis[] {
  const lines = input.map(markAdlibs);
  const counts = new Map<string, number>();
  for (const line of lines) {
    for (const word of line.words) {
      const c = core(word.text);
      if (c && !isSmall(word.text)) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  const titleWords = new Set(title.split(/\s+/).map(core).filter((c) => c.length > 1));

  return lines.map((line, index) => {
    if (line.words.length < 2) return NONE;
    const scores = scoreLine(lines, index, counts, titleWords);
    let pick = -1;
    let runnerUp = -1;
    scores.forEach((s, i) => {
      if (pick === -1 || s > scores[pick]) {
        runnerUp = pick;
        pick = i;
      } else if (runnerUp === -1 || s > scores[runnerUp]) {
        runnerUp = i;
      }
    });
    if (pick === -1 || scores[pick] < MIN_SCORE) return NONE;
    const tie = runnerUp !== -1 && scores[runnerUp] >= MIN_SCORE && scores[pick] - scores[runnerUp] <= TIE;
    return { pick, runnerUp: tie ? runnerUp : -1 };
  });
}
