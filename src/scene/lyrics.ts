import { Constellation, constellationSeed } from "./constellation";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/inter";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/poppins/800.css";
import { gsap } from "gsap";
import type { Config, LyricLine } from "../ipc";
import { applyVariables, lyricVariables, MOTION_SPEED_DEFAULT } from "./appearance";
import { findLineIndex } from "../state/playback";
import { classifyLine, type LineStyle } from "./lyricStyle";
import { fitLyricElement, measureElement, type FontFit } from "./lyricFit";
import { editEntrance, editExit, editStagger } from "./editMotion";
import { NONE, songEmphasis, type LineEmphasis } from "./emphasis";
import { wordColour } from "./lexicon";
import { Drift } from "./drift";
import { Focus } from "./focus";
import { Reel } from "./reel";
import { MetroMap } from "./metro";
import { cueFor, dressCueWord, holdSeconds, playCue } from "./wordCues";
import { activeWordAt, DEFAULT_MOTION, type MotionStyle, type TimedLyricLine, type WordTiming } from "./motionStyle";
import { Poster } from "./poster";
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

function fitCaption(line: HTMLElement, motion: MotionStyle, multiplier: number): FontFit {
  const stacked = line.classList.contains("is-stack");
  line.dataset.fit = stacked ? "stack" : "flow";
  const flow = () => fitLyricElement(line, motion, multiplier, (_, room) => {
    line.style.maxInlineSize = `${room.w}px`;
    return measureElement(line);
  });
  if (!stacked) return flow();
  line.style.removeProperty("max-inline-size");
  const stack = fitLyricElement(line, motion, multiplier, () => measureElement(line), true);
  if (stack.readable || !stack.size) return stack;
  // Merge the rows into a wrapping block when the original stack cannot reach its readable size.
  line.dataset.fit = "compact";
  const compact = flow();
  if (compact.size >= stack.size) return compact;
  line.dataset.fit = "stack";
  line.style.removeProperty("max-inline-size");
  line.style.fontSize = `${stack.size}px`;
  return stack;
}

/** Remap time within each word without moving any word's onset on the audio clock. */
export function motionPosition(timing: readonly WordTiming[], ms: number, speed: number): number {
  if (speed === 1) return ms;
  const i = activeWordAt(timing, ms);
  if (i < 0) return ms;
  const start = timing[i].start;
  const next = timing[i + 1]?.start ?? Infinity;
  return Math.min(start + (ms - start) * speed, Math.max(start, next - 0.2));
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

export function wordTiming(line: LyricLine): WordTiming[] {
  return line.words.map(({ start_ms: start }, i) => ({
    i, start, end: line.words[i + 1]?.start_ms ?? line.end_ms,
  }));
}

export class LyricsView {
  /** The current line as a constellation (only in that motion style). */
  private sky: Constellation | null = null;
  private poster: Poster | null = null;
  private metro: MetroMap | null = null;
  private drift: Drift | null = null;
  private focus: Focus | null = null;
  private reel: Reel | null = null;
  private readonly note: SVGSVGElement;
  /** The last strong word, huge and faint behind the block (Instagram look). */
  private readonly ghost: HTMLElement;
  private readonly motionPreference = typeof matchMedia === "function"
    ? matchMedia("(prefers-reduced-motion: reduce)")
    : undefined;
  private readonly tweens = new Set<gsap.core.Animation>();
  private lines: LyricLine[] = [];
  private timedLines: (TimedLyricLine | undefined)[] = [];
  private position: number | undefined;
  private reduced = this.motionPreference?.matches ?? false;
  private lastPosterGhost = -Infinity;
  private lineIndex = -1;
  private lineElement: HTMLElement | null = null;
  private words: HTMLSpanElement[] = [];
  private revealed = 0;
  private paused = false;
  private lineStyle: LineStyle = { style: "slide", dir: 1, depth: "front" };
  private editMode = false;
  /** Edit-style look, picked from the tray. */
  private motion: MotionStyle = DEFAULT_MOTION;
  private motionSpeed = MOTION_SPEED_DEFAULT;
  private multiplier = 1;
  private fit: FontFit = { size: 0, readable: false };
  private geometry = "";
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
  onFit?: () => void;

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
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => this.fitLine()).observe(box);
    }
    document.fonts?.addEventListener("loadingdone", () => this.fitLine());
  }

  /** Depth scenes switch to edit-style animations and behind/front placement. */
  setEditMode(on: boolean): void {
    this.editMode = on;
    if (!on) this.box.dataset.depth = "front";
  }

  setMotion(style: MotionStyle): void {
    if (style === this.motion) return;
    const driftLine = this.motion === "drift" && style === "poster" ? this.timedLines[this.lineIndex] : undefined;
    this.motion = style;
    this.box.dataset.motion = style;
    if (this.position === undefined) return;
    this.jumpTo(this.position);
    if (driftLine && !this.reduced && !this.paused) {
      const ghost = this.box.ownerDocument.createElement("div");
      ghost.className = "lyrics-line poster-exit poster-drift-ghost";
      ghost.lang = driftLine.lang;
      ghost.dir = "auto";
      ghost.textContent = driftLine.text;
      ghost.setAttribute("aria-hidden", "true");
      this.showPosterGhost(ghost, this.position);
    }
  }

  setAppearance(cfg: Config, motion: MotionStyle): void {
    const speed = cfg.motionSpeed?.[motion] ?? MOTION_SPEED_DEFAULT;
    const speedChanged = speed !== this.motionSpeed;
    this.motionSpeed = speed;
    this.multiplier = cfg.lyricAppearance?.scale ?? 1;
    this.box.dataset.appearance = "";
    this.box.dataset.align = cfg.lyricAppearance?.alignment ?? "center";
    this.box.dataset.colourMode = cfg.lyricAppearance?.colourMode ?? "auto";
    const variables = lyricVariables(cfg, speed);
    applyVariables(this.box, variables);
    const geometry = JSON.stringify([cfg.lyricAppearance?.scale, cfg.lyricAppearance?.lineSpacing,
      cfg.lyricAppearance?.letterSpacing, cfg.lyricAppearance?.weight, cfg.lyricAppearance?.alignment]);
    const changed = geometry !== this.geometry;
    this.geometry = geometry;
    if (motion !== this.motion) this.setMotion(motion);
    else if (changed) this.refit();
    if (speedChanged && !this.reduced) {
      this.focus?.setSpeed(speed);
      for (const tween of this.tweens) tween.timeScale(speed);
    }
  }

  refit(): void { this.fitLine(); }

  get fontFit(): FontFit { return this.fit; }

  private fitLine(): void {
    const element = this.lineElement;
    if (!element) return;
    const scale = this.multiplier;
    this.fit = this.sky?.fit(scale) ?? this.poster?.fit(scale) ?? this.focus?.fit(scale)
      ?? this.drift?.fit(scale) ?? this.reel?.fit(scale) ?? this.metro?.fit(scale) ?? fitCaption(element, this.motion, scale);
    this.onFit?.();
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
    if (!this.paused && this.metro && !this.metro.element.hidden) this.metro.beat(performance.now());
  }

  setLines(lines: LyricLine[] | null): void {
    this.clearLines();
    this.lines = lines ?? [];
    this.emphasis = songEmphasis(this.lines, this.title);
    this.turkishSong = this.lines.some((line) => TURKISH_LETTERS.test(line.text));
    this.timedLines = this.lines.map((line, index) => line.text === "" ? undefined : {
      index, text: line.text, words: line.words.map(({ text }) => text.trim()),
      timing: wordTiming(line), lang: lineLanguage(line.text, this.turkishSong),
    });
    this.position = undefined;
    this.renderLine(-1, 0);
  }

  tick(ms: number): void {
    if (this.paused) return;
    if (this.reduced !== (this.motionPreference?.matches ?? false)
      || (this.position !== undefined && ms < this.position - 80)) {
      this.jumpTo(ms);
      return;
    }
    ms = Math.max(ms, this.position ?? ms);
    this.position = ms;
    const index = this.displayIndex(ms);
    if (index !== this.lineIndex) {
      this.exitLine(index, ms);
      this.renderLine(index, ms);
    }

    if (this.usesWordTiming()) {
      this.progress(ms);
      return;
    }
    const words = this.revealWords(ms);
    if (words === undefined) return;

    if (this.sky) {
      this.sky.reveal(words.map((word) => Number(word.dataset.i)), this.reduced);
      for (const part of this.sky.element.querySelectorAll<HTMLElement>(".qs-node, .qs-link")) {
        if (!part.style.transitionDelay) continue;
        part.style.setProperty("--lyric-delay", `calc(${part.style.transitionDelay} * var(--lyric-motion-time))`);
        part.style.removeProperty("transition-delay");
      }
    } else if (this.reduced) {
      this.track(gsap.fromTo(words, { opacity: 0 }, { opacity: 1, duration: 0.3, stagger: 0.04 }));
    } else if (this.editMode) {
      this.animateStack(words);
    } else {
      const { from, to } = wordEntrance(this.lineStyle);
      if (this.motion === "cinematic") {
        this.track(gsap.fromTo(words, { x: `${this.lineStyle.dir * 0.5}em`, opacity: 0 },
          { ...wordEnd(this.lineStyle), duration: 0.7, ease: "expo.out", stagger: 0.08 }));
      } else if (this.motion === "hard") {
        this.track(gsap.fromTo(words, { scale: 1.35, opacity: 0 },
          { ...wordEnd(this.lineStyle), duration: 0.16, ease: "power4.out", stagger: 0.03 }));
      } else {
        this.track(gsap.fromTo(words, from, { ...wordEnd(this.lineStyle), ...to }));
      }
    }
  }

  jumpTo(ms: number): void {
    this.clearLines();
    this.position = ms;
    this.reduced = this.motionPreference?.matches ?? false;
    this.renderLine(this.displayIndex(ms), ms, true);
    if (this.usesWordTiming()) {
      this.progress(ms, true);
      return;
    }
    const words = this.revealWords(ms);
    if (words !== undefined) {
      if (this.sky) this.sky.reveal(words.map((word) => Number(word.dataset.i)), true);
      else gsap.set(words, this.reduced ? { opacity: 1 } : wordEnd(this.lineStyle));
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

  private usesWordTiming(): boolean {
    return this.motion === "focus" || this.motion === "drift" || this.motion === "poster" || this.motion === "metro"
      || this.motion === "reel";
  }

  private displayIndex(ms: number): number {
    const index = findLineIndex(this.lines, ms);
    const first = this.timedLines[index]?.timing[0]?.start;
    return this.usesWordTiming() && index > 0 && first !== undefined && ms < first ? index - 1 : index;
  }

  private progress(ms: number, instant = false): void {
    if (!this.lineElement) return;
    this.focus?.progress(ms);
    this.drift?.progress(ms, instant);
    this.reel?.progress(ms, instant, (index) => this.isAccent(index));
    if (this.poster) {
      const timing = this.timedLines[this.lineIndex]?.timing ?? [];
      this.poster.progress(instant || this.reduced ? ms : motionPosition(timing, ms, this.motionSpeed), instant);
    }
    this.metro?.progress(ms, instant);
  }

  private renderLine(index: number, ms: number, instant = false): void {
    this.sky = null;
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
    if (this.motion === "constellation") {
      this.renderSky(line, index);
      return;
    }
    const timed = this.timedLines[index];
    if (timed && this.usesWordTiming()) {
      this.renderTimed(timed, this.timedLines[index + 1], ms, instant);
      return;
    }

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
    this.fitLine();
  }

  /** The constellation look: the line is a field of stars, one per word. */
  private renderSky(line: LyricLine, index: number): void {
    const sky = new Constellation(this.box.ownerDocument, line.words.map((w) => w.text), constellationSeed(line.text, index), lineLanguage(line.text, this.turkishSong));
    this.box.dataset.depth = "front";
    this.box.append(sky.element);
    this.sky = sky;
    this.lineElement = sky.element;
    this.words = sky.nodes;
    this.fitLine();
  }

  private renderTimed(line: TimedLyricLine, next: TimedLyricLine | undefined, ms: number, instant: boolean): void {
    const document = this.box.ownerDocument;
    this.box.dataset.depth = "front";
    if (this.motion === "focus") {
      if (this.focus) this.focus.show(line, next, instant);
      else this.focus = new Focus(document, line, next, this.reduced, this.track, this.motionSpeed);
      this.lineElement = this.focus.element;
    } else if (this.motion === "drift") {
      if (this.drift) this.drift.show(line, next, ms, instant);
      else this.drift = new Drift(document, line, next, this.reduced, this.track);
      this.lineElement = this.drift.element;
    } else if (this.motion === "reel") {
      if (this.reel) this.reel.show(line, next, ms, instant);
      else this.reel = new Reel(document, line, next, this.reduced, this.track);
      this.lineElement = this.reel.element;
    } else if (this.motion === "poster") {
      this.poster = new Poster(document, line, next, constellationSeed(line.text, line.index), this.reduced);
      this.lineElement = this.poster.element;
    } else {
      const previous = this.timedLines.findLast((entry) => entry !== undefined && entry.index < line.index);
      if (this.metro) this.metro.show(line, next, previous, instant || this.metro.element.hasAttribute("hidden"));
      else this.metro = new MetroMap(document, line, next, previous, this.reduced, this.track);
      this.lineElement = this.metro.element;
    }
    if (this.lineElement.parentElement !== this.box) this.box.append(this.lineElement);
    this.fitLine();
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
    let accentChanged = false;
    for (const word of words) {
      word.classList.add("is-in");
      if (!this.sky && this.isAccent(Number(word.dataset.i))) {
        word.classList.add("is-accent");
        accentChanged = true;
      }
    }
    if (accentChanged) this.fitLine();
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

  private exitLine(nextIndex: number, ms: number): void {
    const element = this.lineElement;
    if (element === null) return;
    const continues = this.timedLines[nextIndex] !== undefined;
    if (this.focus) {
      if (!continues) {
        this.focus.exit();
        this.focus = null;
      }
      return;
    }
    if (this.drift) {
      if (!continues) {
        this.drift.exit(ms);
        this.drift = null;
      }
      return;
    }
    if (this.reel) {
      if (!continues) {
        this.reel.exit(ms);
        this.reel = null;
      }
      return;
    }
    if (this.metro) {
      if (!continues) this.metro.hide();
      return;
    }
    if (this.poster) {
      if (!this.reduced) this.showPosterGhost(this.poster.exitGhost(), ms);
      this.poster.dispose();
      this.poster = null;
      element.remove();
      return;
    }

    const words = this.words;
    element.classList.add("is-leaving");
    if (this.ghost.textContent) {
      this.ghost.textContent = "";
      gsap.set(this.ghost, { opacity: 0 });
    }
    // A stacked line fills the box, so it gets out of the way fast instead of overlapping the next.
    const exit = this.motionPreference?.matches
      ? { opacity: 0, duration: 0.35 }
      : this.sky
        ? { opacity: 0, scale: 0.97, duration: 0.45, ease: "power2.inOut" }
        : this.editMode || this.motion !== DEFAULT_MOTION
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

  private showPosterGhost(ghost: HTMLElement, ms: number): void {
    if (ms - this.lastPosterGhost < 380) return;
    this.lastPosterGhost = ms;
    ghost.style.opacity = "0.35";
    ghost.style.scale = "1";
    this.box.append(ghost);
    // A horizontal smear that fades out (no filter): the ghost stretches as it leaves.
    this.track(gsap.to(ghost.style, { opacity: 0, scale: "1.25 1.1", duration: 0.15, ease: "expo.out" }), () => ghost.remove());
  }

  private clearLines(): void {
    this.sky = null;
    this.poster?.dispose();
    this.focus?.dispose();
    this.poster = null;
    this.metro = null;
    this.drift = null;
    this.focus = null;
    this.reel = null;
    for (const tween of [...this.tweens]) tween.kill();
    this.tweens.clear();
    this.lastPosterGhost = -Infinity;
    this.ghost.textContent = "";
    this.ghost.style.opacity = "0";
    for (const line of this.box.querySelectorAll(":scope > .lyrics-line")) line.remove();
  }

  private track = (tween: gsap.core.Animation, onComplete?: () => void): void => {
    if (!this.reduced) tween.timeScale(this.motionSpeed);
    this.tweens.add(tween);
    tween.eventCallback("onComplete", () => {
      this.tweens.delete(tween);
      onComplete?.();
    });
    tween.eventCallback("onInterrupt", () => { this.tweens.delete(tween); });
    if (this.paused) tween.pause();
  };
}
