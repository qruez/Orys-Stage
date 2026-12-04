import type { LyricLine } from "../ipc";

/**
 * How a lyric line enters, chosen from what the line is:
 * - drop:    first line of the song or after an instrumental break (a fresh start)
 * - chorus:  a line the song already sang (hooks glow with the album colour)
 * - whisper: an ad-lib in parentheses (small, soft)
 * - punch:   a short or shouted line (each word hits big)
 * - slide:   everything else, alternating left and right
 */
export type LyricStyle =
  | "slide" | "drop" | "chorus" | "punch" | "whisper"
  // Edit-style variants used by depth scenes (music edits / AMV look):
  | "hang" | "hammer" | "collide" | "launch";

/** Behind the scene figure (partly hidden) or in front of it. */
export type LyricDepth = "behind" | "front";

export interface LineStyle {
  style: LyricStyle;
  /** Side the line enters from: -1 left, 1 right. It leaves towards the other side. */
  dir: 1 | -1;
  depth: LyricDepth;
}

export interface ClassifyOptions {
  /** Depth scene: swap classic styles for edit-style ones and place lines in depth. */
  edit?: boolean;
}

/** Lines longer than this stay in front, so the figure never hides most of a line. */
const BEHIND_MAX_CHARS = 38;

const EDIT_STYLE: Record<string, LyricStyle> = {
  drop: "launch",
  chorus: "collide",
  punch: "hammer",
  slide: "hang",
  whisper: "whisper",
};

function normalize(text: string): string {
  return text
    .toLocaleLowerCase("tr")
    // Dotted/dotless i fold together so "İstanbul" and "istanbul" match.
    .replace(/[ıi̇]/g, "i")
    .replace(/[\p{P}\p{S}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isShouted(text: string): boolean {
  if (text.trimEnd().endsWith("!")) return true;
  const letters = text.replace(/[^\p{L}]/gu, "");
  return letters.length > 3 && letters === letters.toLocaleUpperCase("tr") && letters !== letters.toLocaleLowerCase("tr");
}

export function classifyLine(lines: LyricLine[], index: number, options: ClassifyOptions = {}): LineStyle {
  const classic = classicStyle(lines, index);
  if (!options.edit) return { ...classic, depth: "front" };
  const style = EDIT_STYLE[classic.style];
  const quiet = style === "hang" || style === "whisper";
  const short = (lines[index]?.text.trim().length ?? 0) <= BEHIND_MAX_CHARS;
  return { style, dir: classic.dir, depth: quiet && short ? "behind" : "front" };
}

function classicStyle(lines: LyricLine[], index: number): Omit<LineStyle, "depth"> {
  const line = lines[index];
  const dir: 1 | -1 = index % 2 === 0 ? -1 : 1;
  const text = line?.text.trim() ?? "";

  if (text.startsWith("(") && text.endsWith(")")) return { style: "whisper", dir };
  if (index === 0 || lines[index - 1]?.text.trim() === "") return { style: "drop", dir };

  const key = normalize(text);
  if (key && lines.slice(0, index).some((earlier) => normalize(earlier.text) === key)) {
    return { style: "chorus", dir };
  }
  if (line.words.length <= 3 || isShouted(text)) return { style: "punch", dir };
  return { style: "slide", dir };
}
