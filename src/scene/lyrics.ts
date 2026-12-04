import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource/instrument-serif/400-italic.css";
import { gsap } from "gsap";
import type { LyricLine } from "../ipc";
import { findLineIndex } from "../state/playback";
import { classifyLine, type LineStyle } from "./lyricStyle";
import { editEntrance, editExit, editStagger } from "./editMotion";
import { NONE, songEmphasis, type LineEmphasis } from "./emphasis";
import { wordColour } from "./lexicon";
import { cueFor, dressCueWord, holdSeconds, playCue } from "./wordCues";
import { DEFAULT_MOTION, type MotionStyle } from "./motionStyle";
import type { Section } from "./section";
import { stackLayout, type Entrance, type StackWord } from "./stackLayout";

const svgNamespace = "http://www.w3.org/2000/svg";

type Vars = gsap.TweenVars;

/** Resting state of a revealed word for each style. */
function wordEnd({ style }: LineStyle): Vars {
  return { x: 0, y: 0, scale: 1, rotation: 0, opacity: style === "whisper" ? 0.72 : 1 };
}

/** Where each word starts and how it travels in, per style. */
function wordEntrance({ style, dir }: LineStyle): { from: Vars; to: Vars } {
  switch (style) {
    case "drop":
      return {
        from: { y: "-1.1em", scale: 1.25, opacity: 0 },
        to: { duration: 0.5, ease: "expo.out", stagger: 0.05 },
      };
    case "chorus":
      return {
        from: { scale: 1.15, opacity: 0 },
        to: { duration: 0.6, ease: "expo.out", stagger: 0.035 },
      };
    case "punch":
      return {
        from: { scale: 1.9, rotation: dir * -7, opacity: 0 },
        to: { duration: 0.38, ease: "power4.out", stagger: 0.06 },
      };
    case "whisper":
      return {
        from: { y: "0.35em", opacity: 0 },
        to: { duration: 0.7, ease: "sine.out", stagger: 0.06 },
      };
    default:
      return {
        from: { x: `${dir * 1.3}em`, opacity: 0 },
        to: { duration: 0.5, ease: "power3.out", stagger: 0.04 },
      };
  }
}

/** How a line leaves: towards the side opposite to where it came from. */
function lineExit({ style, dir }: LineStyle): Vars {
  if (style === "launch" || style === "hammer") {
    return { y: "-1.4em", opacity: 0, duration: 0.3, ease: "power3.in" };
  }
  if (style === "collide") return { scale: 1.18, opacity: 0, duration: 0.32, ease: "power2.in" };
  if (style === "hang") return { rotation: dir * 18, y: "0.8em", opacity: 0, duration: 0.4, ease: "power2.in" };
  if (style === "whisper") return { opacity: 0, duration: 0.45, ease: "sine.in" };
  if (style === "chorus") return { scale: 1.08, opacity: 0, duration: 0.4, ease: "power2.in" };
  return { x: `${-dir * 1.6}em`, opacity: 0, duration: 0.35, ease: "power2.in" };
}

/** Largest row scale for a row holding the line's hero word, and for any other row. */
const HERO_ROW_CAP = 1.9;
const ROW_CAP = 1.4;

/**
 * Poster fit for a stacked line: each row grows to span the box (capped, so small rows stay
 * small), then the whole stack shrinks if it ends up taller than the box. Reads come before
 * writes, so each pass costs one layout; it runs once per line, never per frame.
 */
export function fitRows(line: HTMLElement, poster = true): void {
  const rows = [...line.querySelectorAll<HTMLElement>(":scope > .lyrics-row")];
  const box = line.clientWidth;
  const widths = rows.map((row) => row.offsetWidth);
  rows.forEach((row, i) => {
    if (!poster || !box || !widths[i]) return;
    const smallOnly = row.querySelector(':scope > :not([data-tier="s"])') === null;
    const cap = smallOnly ? 1 : row.querySelector(':scope > [data-tier="xl"]') ? HERO_ROW_CAP : ROW_CAP;
    row.style.setProperty("--row-fit", Math.min(cap, box / widths[i]).toFixed(3));
  });
  const room = line.parentElement?.clientHeight ?? 0;
  const height = line.scrollHeight;
  if (room && height > room) line.style.setProperty("--fit", (room / height).toFixed(3));
}

const TURKISH_LETTERS = /[ğüşıöçĞÜŞİÖÇ]/;

/**
 * Case rules follow the language: English "digger" must not uppercase to a Turkish dotted İ,
 * while a Turkish line without ğüşıöç ("seninleyim") still needs one. A Turkish song is
 * Turkish unless a line looks English.
 */
export function lineLanguage(text: string, turkishSong: boolean): "tr" | "en" {
  if (TURKISH_LETTERS.test(text)) return "tr";
  if (!turkishSong) return "en";
  return /\b(the|you|and|my|me|i'm|it's|your|with|that|this|don't|baby|love|oh)\b/i.test(text) ? "en" : "tr";
}

export function wordsRevealedAt(line: LyricLine, ms: number): number {
  let count = 0;
  for (const word of line.words) {
    if (word.start_ms <= ms) count++;
  }
  return count;
}

export class LyricsView {
  private readonly note: SVGSVGElement;
  /** The last strong word, huge and faint behind the block (Instagram look). */
  private readonly ghost: HTMLElement;
  private readonly motionPreference = typeof matchMedia === "function"
    ? matchMedia("(prefers-reduced-motion: reduce)")
    : undefined;
  private readonly tweens = new Set<gsap.core.Animation>();
  private lines: LyricLine[] = [];
  private lineIndex = -1;
  private lineElement: HTMLElement | null = null;
  private words: HTMLSpanElement[] = [];
  private revealed = 0;
  private paused = false;
  private lineStyle: LineStyle = { style: "slide", dir: 1, depth: "front" };
  private editMode = false;
  /** Edit-style look, picked from the tray. */
  private motion: MotionStyle = DEFAULT_MOTION;
  /** Any line of the song uses Turkish-only letters. */
  private turkishSong = false;
  /** Stack placement of each word of the current line (edit mode only). */
  private stack: StackWord[] = [];
  /** The accented word of each bar, worked out once per song. */
  private emphasis: LineEmphasis[] = [];
  /** Word chosen for the current bar, once the beat has settled a tie (-1: none yet). */
  private accent = -1;
  private title = "";
  /** When the last hard beat landed (performance.now ms). */
  private lastBeat = -Infinity;
  /** Where the song is now (src/scene/section.ts); a line keeps the one it started in. */
  private section: Section = "normal";
  private lineSection: Section = "normal";
  /** 0..1, how hard impacts hit right now (from the music). */
  private intensity = 0.5;
  /** Called when a hammer/collide word lands, with its strength (0..1). */
  onImpact?: (strength: number) => void;

  constructor(private readonly box: HTMLElement) {
    const document = box.ownerDocument;
    const note = document.createElementNS(svgNamespace, "svg");
    note.classList.add("lyrics-note", "is-visible");
    note.setAttribute("viewBox", "0 0 24 24");
    note.setAttribute("fill", "currentColor");
    note.setAttribute("aria-hidden", "true");

    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", "M10 4h2c0 3.5 5 4.4 5 8h-2c0-1.6-1.4-2.8-3-3.7V17a4.5 3.5 0 1 1-2-2.9V4Z");
    note.append(path);

    this.note = note;
    this.ghost = document.createElement("div");
    this.ghost.className = "lyrics-ghost";
    this.ghost.setAttribute("aria-hidden", "true");
    box.classList.add("lyrics");
    box.dataset.motion = this.motion;
    box.append(this.ghost, note);
  }

  /** Depth scenes switch to edit-style animations and behind/front placement. */
  setEditMode(on: boolean): void {
    this.editMode = on;
    if (!on) this.box.dataset.depth = "front";
  }

  setMotion(style: MotionStyle): void {
    this.motion = style;
    this.box.dataset.motion = style;
  }

  setIntensity(value: number): void {
    this.intensity = Math.min(1, Math.max(0, value));
  }

  /** Calm parts are written plainly; hooks get echoes behind each word. Takes effect at the next line. */
  setSection(section: Section): void {
    this.section = section;
  }

  /** The song title helps find the accented words; set it before `setLines`. */
  setTitle(title: string): void {
    this.title = title;
  }

  /** A beat from the audio analysis; a hard one can break an accent tie. */
  noteBeat(strength: number): void {
    if (strength >= 0.6) this.lastBeat = performance.now();
  }

  setLines(lines: LyricLine[] | null): void {
    this.clearLines();
    this.lines = lines ?? [];
    this.emphasis = songEmphasis(this.lines, this.title);
    this.turkishSong = this.lines.some((line) => TURKISH_LETTERS.test(line.text));
    this.renderLine(-1);
  }

  tick(ms: number): void {
    const index = findLineIndex(this.lines, ms);
    if (index !== this.lineIndex) {
      this.exitLine();
      this.renderLine(index);
    }

    const words = this.revealWords(ms);
    if (words === undefined) return;

    if (this.motionPreference?.matches) {
      this.track(gsap.fromTo(words, { opacity: 0 }, { opacity: 1, duration: 0.3, stagger: 0.04 }));
    } else if (this.editMode) {
      this.animateStack(words);
    } else {
      const { from, to } = wordEntrance(this.lineStyle);
      this.track(gsap.fromTo(words, from, { ...wordEnd(this.lineStyle), ...to }));
    }
  }

  jumpTo(ms: number): void {
    this.clearLines();
    this.renderLine(findLineIndex(this.lines, ms));
    const words = this.revealWords(ms);
    if (words !== undefined) {
      gsap.set(words, this.motionPreference?.matches ? { opacity: 1 } : wordEnd(this.lineStyle));
    }
  }

  pause(): void {
    this.paused = true;
    for (const tween of this.tweens) tween.pause();
  }

  resume(): void {
    this.paused = false;
    for (const tween of this.tweens) tween.resume();
  }

  private renderLine(index: number): void {
    this.lineIndex = index;
    this.lineElement = null;
    this.words = [];
    this.stack = [];
    this.revealed = 0;
    const emphasis = this.emphasis[index] ?? NONE;
    // Without a tie the accent is known now; with one, the beat decides at the first of the two.
    this.accent = emphasis.runnerUp === -1 ? emphasis.pick : -1;

    const line = this.lines[index];
    const hasLyrics = line !== undefined && line.text !== "";
    this.note.classList.toggle("is-visible", !hasLyrics);
    if (!hasLyrics) return;

    const document = this.box.ownerDocument;
    const element = document.createElement("div");
    element.classList.add("lyrics-line");
    this.lineStyle = classifyLine(this.lines, index, { edit: this.editMode });
    this.box.dataset.depth = this.lineStyle.depth;
    element.dataset.style = this.lineStyle.style;
    this.lineSection = this.editMode ? this.section : "normal";
    element.dataset.section = this.lineSection;
    element.lang = lineLanguage(line.text, this.turkishSong);
    element.style.setProperty("--dir", String(this.lineStyle.dir));
    element.classList.toggle("is-long", line.words.length > 12 || line.text.length > 60);
    element.classList.toggle("is-xlong", line.words.length > 24 || line.text.length > 120);
    this.words = line.words.map(({ text }, i) => {
      const span = document.createElement("span");
      span.className = "lyrics-word";
      span.dataset.i = String(i);
      span.textContent = text;
      span.dataset.text = text;
      // A colour word keeps its own colour, whatever the album cover tints the scene.
      const hue = wordColour(text);
      if (hue) {
        span.dataset.hue = "";
        span.style.setProperty("--hue", hue);
      }
      const cue = cueFor(text, line.words[i - 1]?.text);
      if (cue) dressCueWord(span, cue);
      return span;
    });
    if (this.editMode) {
      const rows = stackLayout(line.words.map((w) => w.text), index, (this.emphasis[index] ?? NONE).pick);
      element.classList.add("is-stack");
      for (const row of rows) {
        const rowElement = document.createElement("div");
        rowElement.className = "lyrics-row";
        rowElement.dataset.align = row.align;
        for (const word of row.words) {
          const span = this.words[word.i];
          span.dataset.tier = word.tier;
          this.stack[word.i] = word;
          rowElement.append(span);
        }
        element.append(rowElement);
      }
    } else {
      element.append(...this.words);
    }
    this.box.append(element);
    this.lineElement = element;
    // Calm lines stay plain: every row at the same size instead of a poster fit.
    if (this.editMode) fitRows(element, this.lineSection !== "calm");
  }

  /**
   * Stacked edit entrances: each word comes from its own place with its own move. Hard hits
   * (slam, zoom) shake the scene; their force follows the music's current intensity.
   */
  private animateStack(words: HTMLSpanElement[]): void {
    if (this.lineSection === "calm") {
      // Plain writing: grey to white, no snap, no impact, no ghost.
      this.track(gsap.fromTo(words, { opacity: 0.3 }, { opacity: 1, duration: 0.3, ease: "power2.out", stagger: 0.03 }));
      return;
    }
    const power = 0.6 + 0.8 * this.intensity;
    const hook = this.lineSection === "hook";
    if (this.motion === "instagram" || hook) this.showGhost(words, hook);
    // Hook: copies of each word grow and fade behind it (CSS .is-echo), like a lyric-edit echo.
    if (hook) for (const word of words) word.classList.add("is-echo");
    words.forEach((word, k) => {
      const placed = this.stack[Number(word.dataset.i)];
      const entrance: Entrance = placed?.entrance ?? "rise";
      const hero = placed?.tier === "xl";
      const stagger = editStagger(this.motion);
      this.track(gsap.timeline({ delay: k * stagger }).add(editEntrance(this.motion, word, entrance, power, hero, () => {
        this.onImpact?.(hero ? Math.min(1, this.intensity + 0.35) : this.intensity * 0.6);
      })));
    });
  }

  /** Puts the strongest newly sung word behind the block; small connectors never replace it. */
  private showGhost(words: HTMLSpanElement[], hook = false): void {
    const rank = { s: 0, m: 1, l: 2, xl: 3 } as const;
    let best: HTMLSpanElement | null = null;
    for (const word of words) {
      const tier = this.stack[Number(word.dataset.i)]?.tier ?? "m";
      if (tier === "s") continue;
      if (!best || rank[tier] >= rank[this.stack[Number(best.dataset.i)]?.tier ?? "m"]) best = word;
    }
    if (!best || this.ghost.textContent === (best.dataset.text ?? "")) return;
    this.ghost.textContent = best.dataset.text ?? "";
    this.ghost.lang = this.lineElement?.lang ?? "";
    this.track(gsap.fromTo(this.ghost, { opacity: hook ? 0.3 : 0.16, scale: hook ? 1.2 : 1.12 }, { opacity: hook ? 0.15 : 0.09, scale: 1, duration: 0.7, ease: "expo.out" }));
  }

  private revealWords(ms: number): HTMLSpanElement[] | undefined {
    if (this.lineElement === null) return;

    const count = wordsRevealedAt(this.lines[this.lineIndex], ms);
    if (count <= this.revealed) return;

    const words = this.words.slice(this.revealed, count);
    for (const word of words) {
      word.classList.add("is-in");
      if (this.isAccent(Number(word.dataset.i))) word.classList.add("is-accent");
    }
    if (!this.motionPreference?.matches) {
      const line = this.lines[this.lineIndex];
      for (const word of words) {
        if (word.dataset.cue === undefined) continue;
        const i = Number(word.dataset.i);
        const next = line.words[i + 1]?.start_ms ?? line.end_ms;
        const cue = playCue(word, holdSeconds(line.words[i].start_ms, next));
        if (cue) this.track(cue);
      }
    }
    this.revealed = count;
    return words;
  }

  /** Whether word `i` of the current bar is its accent; settles a tie on the first of the two. */
  private isAccent(i: number): boolean {
    const { pick, runnerUp } = this.emphasis[this.lineIndex] ?? NONE;
    if (this.accent === -1 && runnerUp !== -1 && i === Math.min(pick, runnerUp)) {
      // A hard beat on this word (it can only look back: no waiting) gives it the accent.
      const onBeat = performance.now() - this.lastBeat <= 160;
      this.accent = onBeat ? i : Math.max(pick, runnerUp);
    }
    return i === this.accent;
  }

  private exitLine(): void {
    const element = this.lineElement;
    if (element === null) return;

    const words = this.words;
    element.classList.add("is-leaving");
    if (this.ghost.textContent) {
      this.ghost.textContent = "";
      gsap.set(this.ghost, { opacity: 0 });
    }
    // A stacked line fills the box, so it gets out of the way fast instead of overlapping the next.
    const exit = this.motionPreference?.matches
      ? { opacity: 0, duration: 0.35 }
      : this.editMode
        ? editExit(this.motion)
        : lineExit({
        style: (element.dataset.style ?? "slide") as LineStyle["style"],
        dir: Number(element.style.getPropertyValue("--dir")) === -1 ? -1 : 1,
        depth: "front",
      });
    this.track(gsap.to(element, exit), () => {
      for (const tween of gsap.getTweensOf(words)) {
        if (this.tweens.delete(tween)) tween.kill();
      }
      element.remove();
    });
  }

  private clearLines(): void {
    for (const tween of this.tweens) tween.kill();
    this.tweens.clear();
    for (const line of this.box.querySelectorAll(":scope > .lyrics-line")) line.remove();
  }

  private track(tween: gsap.core.Animation, onComplete?: () => void): void {
    this.tweens.add(tween);
    tween.eventCallback("onComplete", () => {
      this.tweens.delete(tween);
      onComplete?.();
    });
    if (this.paused) tween.pause();
  }
}
