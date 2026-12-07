import { gsap } from "gsap";
import { fitLyricElement, measureElement } from "./lyricFit";
import type { TimedLyricLine } from "./motionStyle";

type PosterRole = "fill" | "box" | "hollow" | "serif" | "tail";

export interface PosterLayout {
  rows: number[][];
  roles: PosterRole[];
  filler: number | null;
  side: { word: number } | null;
}

const CONNECTORS = new Set([
  "a", "an", "the", "of", "to", "in", "into", "on", "at", "by", "for", "and", "or", "but", "with",
  "ve", "bir", "ile", "gibi", "da", "de", "ki",
]);

export function posterLayout(words: readonly string[], seed: number): PosterLayout {
  const indices = words.map((_, i) => i);
  const tokens = words.map((word) => word.trim().replace(/[^\p{L}\p{N}]/gu, ""));
  const lengths = tokens.map((word, i) => [...(word || words[i])].length);
  const roles: PosterRole[] = tokens.map((word) => CONNECTORS.has(word.toLowerCase()) ? "serif" : "fill");
  const content = indices.filter((i) => roles[i] !== "serif");
  const tailStart = Math.max(2, lengths.findLastIndex((length) => length > 4) + 1);
  const tail = words.length - tailStart >= 3 && content.filter((i) => i < tailStart).length >= 2
    ? indices.slice(tailStart)
    : [];
  const last = content.at(-1);
  const side = !tail.length && words.length >= 5 && content.length >= 4
    && last !== undefined && lengths[last] >= 3 && lengths[last] <= 5
    ? { word: last }
    : null;
  const main = indices.filter((i) => i !== side?.word && !tail.includes(i));
  const candidates = main.filter((i) => roles[i] === "fill");
  const preferred = candidates.filter((i) => lengths[i] >= 3 && lengths[i] <= 5);
  const boxes = preferred.length ? preferred : candidates;
  const box = boxes[(seed >>> 0) % boxes.length];
  if (box !== undefined) roles[box] = "box";
  if (words.length >= 5) {
    const hollow = candidates
      .filter((i) => i !== box)
      .sort((a, b) => lengths[b] - lengths[a])[0];
    if (hollow !== undefined) roles[hollow] = "hollow";
  }
  for (const i of tail) if (roles[i] === "fill") roles[i] = "tail";

  // Keep runs of connectors with the next big word when choosing where to break a row.
  const groups: number[][] = [];
  let pending: number[] = [];
  for (const i of main) {
    // A long outline word gets a row of its own: close the group before it, and after it below.
    if (roles[i] === "hollow" && lengths[i] >= 6 && pending.length) {
      groups.push(pending);
      pending = [];
    }
    pending.push(i);
    if (roles[i] === "serif" && candidates.length) continue;
    groups.push(pending);
    pending = [];
  }
  if (pending.length) groups.at(-1)?.push(...pending);
  const width = (row: number[]) => row.reduce((sum, i) =>
    sum + (lengths[i] + 0.4) * (roles[i] === "serif" ? 0.4 : 1) + (roles[i] === "box" ? 0.6 : 0), 0);
  const rows: number[][] = [];
  const rowCount = Math.min(groups.length, words.length < 5 ? 2 : 3);
  let start = 0;
  for (let remaining = rowCount; remaining > 1; remaining--) {
    const target = width(groups.slice(start).flat()) / remaining;
    let end = start + 1;
    let current = width(groups[start]);
    while (end <= groups.length - remaining && Math.abs(current + width(groups[end]) - target) < Math.abs(current - target)) {
      current += width(groups[end++]);
    }
    rows.push(groups.slice(start, end).flat());
    start = end;
  }
  if (groups.length) rows.push(groups.slice(start).flat());
  const lastRow = rows.at(-1);
  const filler = lastRow && width(lastRow) < 0.6 * Math.max(...rows.map(width)) ? rows.length - 1 : null;
  if (tail.length) rows.push(tail);
  return { rows, roles, filler, side };
}

interface PosterWord {
  node: HTMLSpanElement;
  ink: HTMLSpanElement;
  box?: HTMLElement;
  ghosts: HTMLElement[];
}

export class Poster {
  readonly element: HTMLElement;
  private readonly layout: PosterLayout;
  private readonly words: PosterWord[] = [];
  private readonly rows: HTMLElement[] = [];
  private filler?: HTMLElement;
  private readonly bar?: HTMLElement;
  private readonly fill?: HTMLElement;
  private timeline?: gsap.core.Timeline;

  constructor(
    document: Document,
    private readonly line: TimedLyricLine,
    private readonly nextLine: TimedLyricLine | undefined,
    private readonly seed: number,
    private readonly reduced: boolean,
  ) {
    this.layout = posterLayout(line.words, seed);
    this.element = document.createElement("div");
    this.element.className = "lyrics-line is-poster";
    this.element.lang = line.lang;
    this.element.setAttribute("role", "group");
    this.element.setAttribute("aria-label", line.text);
    const stack = document.createElement("div");
    stack.className = "poster-stack";
    stack.setAttribute("aria-hidden", "true");
    this.layout.rows.forEach((indices, rowIndex) => {
      const mask = document.createElement("div");
      mask.className = "poster-mask";
      const row = document.createElement("div");
      row.className = "poster-row";
      row.classList.toggle("poster-tail", indices.some((i) => this.layout.roles[i] === "tail"));
      if (rowIndex > 0 && !reduced) row.style.translate = "0 0.3em";
      this.rows.push(row);
      indices.forEach((i, column) => row.append(this.buildWord(i, column).node));
      if (this.layout.filler === rowIndex) {
        this.filler = document.createElement("i");
        this.filler.className = "poster-filler";
        this.filler.style.opacity = "0";
        this.filler.setAttribute("aria-hidden", "true");
        if (!reduced) this.filler.style.scale = "0 1";
        row.append(this.filler);
      }
      mask.append(row);
      stack.append(mask);
    });
    this.element.append(stack);

    // The bar is on every multi-row poster; it grows with the line, and a short final word may sit in it.
    if (this.layout.rows.length >= 2) {
      const bar = this.bar = document.createElement("div");
      bar.className = "poster-bar";
      bar.setAttribute("aria-hidden", "true");
      bar.style.opacity = "0";
      const background = this.fill = document.createElement("i");
      background.className = "poster-bar-fill";
      background.style.scale = "1 0";
      bar.append(background);
      if (this.layout.side) bar.append(this.buildWord(this.layout.side.word, 0, true).node);
      this.element.append(bar);
    }
  }

  private buildWord(i: number, column: number, side = false): PosterWord {
    const text = this.line.words[i];
    const role = this.layout.roles[i];
    const node = this.element.ownerDocument.createElement("span");
    node.className = `poster-word ${side ? "side" : role}`;
    node.dataset.i = String(i);
    node.dir = "auto";
    const ink = node.ownerDocument.createElement("span");
    ink.className = "poster-ink";
    ink.textContent = text;
    ink.style.opacity = "0";
    const word: PosterWord = { node, ink, ghosts: [] };
    this.words[i] = word;
    if (!side && role === "box") {
      word.box = node.ownerDocument.createElement("i");
      word.box.className = "poster-box-fill";
      word.box.style.opacity = "0";
      node.append(word.box);
      if (!this.reduced) {
        // The highlight wipes in from the left; the word drops into it.
        word.box.style.scale = "0 1";
        ink.style.translate = "0 -60%";
      }
    } else if (!this.reduced) {
      const direction = role === "hollow" || column > 0 ? 1 : -1;
      if (side) ink.style.translate = "-0.22em -110%";
      else if (role === "hollow" || (role === "fill" && (column > 0 || (this.seed + i) % 2 === 0))) {
        ink.style.translate = `${direction * 0.6}em 0`;
        if (role === "hollow") ink.style.scale = "1.5 1";
        for (const offset of [0.15, 0.3]) {
          const ghost = node.ownerDocument.createElement("span");
          ghost.className = "poster-trail";
          ghost.textContent = text;
          ghost.setAttribute("aria-hidden", "true");
          ghost.style.opacity = "0";
          ghost.style.translate = `${direction * (0.6 + offset)}em 0`;
          node.append(ghost);
          word.ghosts.push(ghost);
        }
      } else if (role !== "serif") ink.style.scale = "1.5 1";
    }
    node.append(ink);
    return word;
  }

  fit(multiplier: number) {
    delete this.element.dataset.compact;
    this.element.style.removeProperty("max-inline-size");
    const poster = fitLyricElement(this.element, "poster", multiplier, () => measureElement(this.element), true);
    if (poster.readable || !poster.size) return poster;
    this.element.dataset.compact = "";
    const compact = fitLyricElement(this.element, "poster", multiplier, (_, room) => {
      this.element.style.maxInlineSize = `${room.w}px`;
      return measureElement(this.element);
    });
    if (compact.size >= poster.size) return compact;
    delete this.element.dataset.compact;
    this.element.style.removeProperty("max-inline-size");
    this.element.style.fontSize = `${poster.size}px`;
    return poster;
  }

  progress(ms: number, instant = false): void {
    const base = this.line.timing[0]?.start ?? ms;
    this.timeline ??= this.buildTimeline(base, instant ? ms : -Infinity);
    if (ms >= base) this.timeline.time((ms - base) / 1000 + 0.0001);
  }

  private buildTimeline(base: number, settledThrough: number): gsap.core.Timeline {
    const timeline = gsap.timeline({ paused: true, defaults: { ease: "expo.out" } });
    const side = this.layout.side?.word;
    const count = this.line.timing.length;
    this.line.timing.forEach(({ i, start, end }, k) => {
      const word = this.words[i];
      const at = (start - base) / 1000;
      const settled = start <= settledThrough;
      const duration = settled ? 0 : this.reduced ? 0.12 : 0.15;
      const row = this.layout.rows.findIndex((indices) => indices[0] === i);
      if (row > 0 && !this.reduced) timeline.to(this.rows[row].style, { translate: "0 0em", duration }, at);
      if (this.bar && k === 0) timeline.to(this.bar.style, { opacity: 1, duration: settled ? 0 : 0.12 }, at);
      // The bar grows one step per sung word, from the bottom; reduced motion sets each step at once.
      if (this.fill) timeline.to(this.fill.style, {
        scale: `1 ${(k + 1) / count}`, duration: settled || this.reduced ? 0 : 0.12,
      }, at);
      if (this.filler && this.layout.filler !== null && i === this.layout.rows[this.layout.filler].at(-1)) {
        timeline.to(this.filler.style, { opacity: 1, duration, ...(this.reduced ? {} : { scale: "1 1" }) }, at);
      }
      const cutoff = Math.min(end, this.nextLine?.timing[0]?.start ?? Infinity);
      // The highlight wipes left to right in about 90 ms; the word drops in 70 ms later.
      const boxTime = settled || this.reduced ? 0 : Math.min(0.09, Math.max(0, cutoff - start) / 2000);
      if (word.box) timeline.to(word.box.style, {
        opacity: 1, duration: this.reduced ? duration : boxTime,
        ...(this.reduced ? {} : { scale: "1 1" }),
      }, at);
      const { style } = word.ink;
      const hollow = this.layout.roles[i] === "hollow" && !this.reduced;
      const rest = {
        opacity: 1, duration: word.box && !this.reduced ? boxTime : hollow && !settled ? 0.12 : duration,
        ...(style.translate && !hollow ? { translate: i === side ? "0em 0%" : word.box ? "0 0%" : "0em 0" } : {}),
        ...(style.scale ? { scale: 1, duration: settled ? 0 : 0.1 } : {}),
      };
      timeline.to(style, rest, at + (word.box && !settled ? 0.07 : 0));
      if (hollow) timeline.to(style, { translate: "0em 0", duration: settled ? 0 : 0.12 }, at);
      if (!settled) word.ghosts.forEach((ghost, j) => {
        timeline.to(ghost.style, { opacity: j === 0 ? 0.3 : 0.15, duration: 0.03 }, at);
        timeline.to(ghost.style, { opacity: 0, translate: "0em 0", duration: 0.12 }, at + 0.03);
      });
    });
    return timeline;
  }

  exitGhost(): HTMLElement {
    const ghost = this.element.cloneNode(true) as HTMLElement;
    ghost.classList.add("poster-exit");
    ghost.setAttribute("aria-hidden", "true");
    return ghost;
  }

  dispose(): void {
    this.timeline?.kill();
  }
}
