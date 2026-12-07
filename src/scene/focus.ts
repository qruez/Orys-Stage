import { gsap } from "gsap";
import { fitLyricElement, measureElement } from "./lyricFit";
import type { TimedLyricLine, TrackLyricAnimation } from "./motionStyle";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** The upcoming line is drawn smaller than the sung one, so it reads as context. */
const PREVIEW_SCALE = 0.85;

export function focusLayout(words: readonly string[]): { letters: string[][] } {
  const widths = words.map((word) => [...graphemes.segment(word)].map(({ segment }) => segment));
  return {
    // Keep joined scripts and CJK whole. Latin graphemes keep combining marks with their letter.
    letters: widths.map((letters) => letters.filter((letter) => /^\p{Script=Latin}/u.test(letter)).length >= 6
      && letters.every((letter) => /^(?:\p{Script=Latin}\p{M}*|[\p{P}\p{N}])$/u.test(letter))
      ? letters
      : []),
  };
}

interface FocusWord {
  dim: HTMLElement[];
  lit: HTMLElement[];
  hot: HTMLElement;
  hotLetters: HTMLElement[];
}

interface FocusRow {
  line: TimedLyricLine;
  element: HTMLElement;
  words: HTMLElement;
  soft: HTMLElement;
  layers: FocusWord[];
}

function buildRow(document: Document, line: TimedLyricLine, reduced: boolean): FocusRow {
  const element = document.createElement("div");
  element.className = "focus-line";
  element.dir = "auto";
  element.lang = line.lang;
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", line.text);
  const words = document.createElement("div");
  words.className = "focus-words";
  words.setAttribute("aria-hidden", "true");
  const soft = document.createElement("div");
  soft.className = "focus-soft";
  soft.setAttribute("aria-hidden", "true");
  const { letters } = focusLayout(line.words);

  const layers = line.words.map((text, i) => {
    const word = document.createElement("span");
    word.className = "focus-word";
    const previewWord = document.createElement("span");
    previewWord.textContent = text;
    soft.append(previewWord);

    function layer(name: string, opacity: number) {
      const node = document.createElement("span");
      node.className = `focus-${name}`;
      word.append(node);
      const parts = reduced ? [] : letters[i];
      if (!parts.length) {
        node.textContent = text;
        node.style.opacity = String(opacity);
        return { node, letters: [node] };
      }
      const spans = parts.map((letter) => {
        const span = document.createElement("span");
        span.textContent = letter;
        span.style.opacity = String(opacity);
        return span;
      });
      node.append(...spans);
      return { node, letters: spans };
    }

    const dim = layer("dim", 1);
    const lit = layer("lit", 0);
    const hot = layer("hot", letters[i].length && !reduced ? 0 : 1);
    hot.node.style.opacity = "0";
    words.append(word);
    return { dim: dim.letters, lit: lit.letters, hot: hot.node, hotLetters: hot.letters.length > 1 ? hot.letters : [] };
  });
  element.append(soft, words);
  return { line, element, words, soft, layers };
}

function wordTimeline(row: FocusRow, reduced: boolean, speed: number): gsap.core.Timeline {
  const timeline = gsap.timeline({ paused: true, defaults: { ease: "none" } });
  const base = row.line.timing[0]?.start ?? 0;
  row.line.timing.forEach(({ i, start, end }) => {
    const { dim, lit, hot, hotLetters } = row.layers[i];
    const at = (start - base) / 1000;
    const length = Math.max(0, (end - start) / 1000);
    const step = lit.length > 1 ? Math.min(1.2 / speed, length) / lit.length : 0;
    const duration = reduced ? 0.15 : lit.length > 1 ? Math.min(0.12 / speed, step) : 0.12 / speed;
    for (let letter = 0; letter < lit.length; letter++) {
      const position = at + letter * step;
      timeline.to(lit[letter].style, { opacity: 0.9, duration }, position);
      timeline.to(dim[letter].style, { opacity: 0, duration }, position);
      if (hotLetters[letter]) timeline.to(hotLetters[letter].style, { opacity: 1, duration }, position);
    }
    timeline.to(hot.style, { opacity: 1, duration: reduced ? 0.15 : 0.12 / speed }, at);
    timeline.to(hot.style, { opacity: 0, duration: 0.4 / speed }, at + length + 0.15 / speed);
  });
  return timeline;
}

export class Focus {
  readonly element: HTMLElement;
  private current: FocusRow | undefined;
  private preview: FocusRow | undefined;
  private leaving: FocusRow | undefined;
  private wordMotion?: gsap.core.Timeline;
  private transition?: gsap.core.Timeline;

  constructor(
    private readonly document: Document,
    line: TimedLyricLine,
    nextLine: TimedLyricLine | undefined,
    private readonly reduced: boolean,
    private readonly track: TrackLyricAnimation,
    private speed = 1,
  ) {
    this.element = document.createElement("div");
    this.element.className = "lyrics-line focus-stack";
    this.show(line, nextLine, true);
  }

  show(line: TimedLyricLine, nextLine: TimedLyricLine | undefined, instant = false): void {
    this.transition?.kill();
    this.leaving?.element.remove();
    this.wordMotion?.kill();
    this.leaving = this.current;
    const promoted = this.preview?.line === line ? this.preview : undefined;
    const fromTop = promoted?.element.offsetTop ?? 0;
    if (!promoted) this.preview?.element.remove();
    this.current = promoted ?? buildRow(this.document, line, this.reduced);
    this.preview = nextLine ? buildRow(this.document, nextLine, this.reduced) : undefined;
    this.element.toggleAttribute("data-preview", !!this.preview);
    const { element, soft, words } = this.current;
    element.dataset.role = "current";
    element.removeAttribute("aria-hidden");
    this.element.append(element);
    const toTop = element.offsetTop;
    if (this.preview) {
      const preview = this.preview.element;
      preview.dataset.role = "preview";
      preview.setAttribute("aria-hidden", "true");
      preview.style.translate = "0 0lh";
      preview.style.scale = String(this.reduced ? 1 : PREVIEW_SCALE);
      this.preview.words.style.opacity = "0";
      this.preview.soft.style.opacity = "1";
      this.element.append(preview);
    }
    this.wordMotion = wordTimeline(this.current, this.reduced, this.reduced ? 1 : this.speed);

    if (instant || !this.leaving) {
      this.leaving?.element.remove();
      this.leaving = undefined;
      element.style.translate = "0 0lh";
      element.style.scale = "1";
      element.style.opacity = "1";
      soft.style.opacity = "0";
      words.style.opacity = "1";
      if (this.preview) this.preview.element.style.opacity = "0.3";
      return;
    }

    const leaving = this.leaving;
    leaving.element.dataset.role = "leaving";
    leaving.element.setAttribute("aria-hidden", "true");
    if (!promoted || this.reduced) {
      element.style.translate = "0 0px";
      element.style.scale = "1";
      element.style.opacity = "0";
      soft.style.opacity = "0";
      words.style.opacity = "1";
    } else {
      // FLIP: the promoted row starts where the preview sat (at preview scale) and glides into its slot.
      element.style.translate = `0 ${fromTop - toTop}px`;
      element.style.scale = String(PREVIEW_SCALE);
      words.style.opacity = "0.2";
    }
    const motion = this.transition = gsap.timeline({
      defaults: { duration: this.reduced ? 0.25 : 0.4, ease: "power2.inOut" },
    });
    // Leave by exactly the row's height plus the gap, so a wrapped two-row line clears the next one.
    const gap = parseFloat(getComputedStyle(this.element).rowGap) || 0;
    motion.to(leaving.element.style, {
      opacity: 0,
      ...(this.reduced ? {} : { translate: `0 -${leaving.element.offsetHeight + gap}px` }),
    }, 0);
    motion.to(leaving.soft.style, { opacity: 1 }, 0).to(leaving.words.style, { opacity: 0 }, 0);
    motion.to(element.style, { opacity: 1, ...(this.reduced ? {} : { translate: "0 0px", scale: 1 }) }, 0);
    motion.to(soft.style, { opacity: 0 }, 0).to(words.style, { opacity: 1 }, 0);
    if (this.preview) {
      const preview = this.preview.element;
      preview.style.opacity = "0";
      if (!this.reduced) preview.style.translate = "0 0.35lh";
      motion.to(preview.style, { opacity: 0.3, ...(this.reduced ? {} : { translate: "0 0lh" }) }, 0);
    }
    this.track(motion, () => leaving.element.remove());
  }

  fit(multiplier: number) {
    const rows = [this.current, this.preview].filter((row) => row !== undefined);
    return rows.map(({ element }, i) => {
      const share = rows.length === 1 ? 1 : i === 0 ? 0.69 : 0.27;
      return fitLyricElement(element, "focus", multiplier, (_, room) => {
        element.style.inlineSize = `${room.w}px`;
        const size = measureElement(element);
        return { w: size.w, h: size.h / share };
      });
    })[0];
  }

  progress(ms: number): void {
    const base = this.current?.line.timing[0]?.start ?? ms;
    if (ms >= base) this.wordMotion?.time((ms - base) / 1000 + 0.0001);
  }

  setSpeed(speed: number): void {
    if (this.reduced || speed === this.speed || !this.current || !this.wordMotion) return;
    this.speed = speed;
    const time = this.wordMotion.time();
    this.wordMotion.time(0).kill();
    this.wordMotion = wordTimeline(this.current, this.reduced, speed);
    this.wordMotion.time(time);
  }

  exit(): void {
    this.dispose();
    this.element.setAttribute("aria-hidden", "true");
    this.element.style.opacity = "1";
    this.track(gsap.to(this.element.style, { opacity: 0, duration: this.reduced ? 0.25 : 0.4 }), () => this.element.remove());
  }

  dispose(): void {
    this.wordMotion?.kill();
    this.transition?.kill();
  }
}
