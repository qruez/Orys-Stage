import { gsap } from "gsap";
import { fitLyricElement } from "./lyricFit";
import { activeWordAt, type TimedLyricLine, type TrackLyricAnimation } from "./motionStyle";
import { smearScale } from "./streak";

/**
 * Makara: a three-slot reel. The previous word sits above, the sung word is large in the middle,
 * and the next word peeks from below, clipped half-way. Each advance rolls the whole column up one slot.
 */
const SLOT_EM = 1;
/** Words beside the sung one are drawn small, and dim. */
const SIDE_SCALE = 0.36;
const PREVIOUS_OPACITY = 0.4;
const NEXT_OPACITY = 0.7;
/** One advance rolls the column up in this long. */
const ROLL_SECONDS = 0.18;
/** Stretch, squash, and the liquid warp settle in this long, with expo.out and no overshoot. */
const SETTLE_SECONDS = 0.22;
const BLOCK_SECONDS = 0.09;
const REFILL_SECONDS = 0.18;
const EXIT_SECONDS = 0.14;
const REDUCED_SECONDS = 0.2;
/** Peak blur on the three slot words during a roll. Only Makara blurs, and never under reduced motion. */
const BLUR_PX = 7;
const STRETCH_Y = 1.6;
const SQUASH_Y = 0.6;
/** Motion-blur copies trail below each word as it rolls up, nearest first. Each copy warps on its own. */
const GHOST_EM = [0.28, 0.56, 0.84] as const;
const GHOST_OPACITY = [0.5, 0.3, 0.15] as const;
const GHOST_SCALE_X = [1.14, 0.92, 1.08] as const;
const GHOST_ROTATE_DEG = [2, -2, 2] as const;
const GHOST_SHIFT_PX = [3, -3, 3] as const;
const GHOST_STAGGER = 0.03;
/** Liquid: an SVG displacement filter on the column whose strength peaks as the roll starts, then melts to zero. */
const LIQUID_PX = 38;
const LIQUID_SECONDS = 0.5;
const LIQUID_ID = "reel-liquid";
const SVG_NS = "http://www.w3.org/2000/svg";

interface LiquidFilter { displace: Element; turbulence: Element }

/** One shared filter per document: low-frequency noise pushes the pixels about like a wobbling surface. */
function liquidFilter(document: Document): LiquidFilter {
  let svg: Element | null = document.getElementById(`${LIQUID_ID}-defs`);
  if (!svg) {
    svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
    svg.id = `${LIQUID_ID}-defs`;
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    (svg as SVGSVGElement).style.position = "absolute";
    svg.innerHTML = `<filter id="${LIQUID_ID}" x="-20%" y="-60%" width="140%" height="220%" color-interpolation-filters="sRGB">`
      + `<feTurbulence type="fractalNoise" baseFrequency="0.012 0.03" numOctaves="2" seed="7" result="noise"/>`
      + `<feDisplacementMap in="SourceGraphic" in2="noise" scale="0" xChannelSelector="R" yChannelSelector="G"/>`
      + `</filter>`;
    document.body.append(svg);
  }
  return {
    turbulence: svg.querySelector("feTurbulence") as Element,
    displace: svg.querySelector("feDisplacementMap") as Element,
  };
}

/** A small sticker next to a word, only when the word matches. Keys are lower-case, letters only. */
const STICKERS: Readonly<Record<string, string>> = {
  open: "🔓", unlock: "🔓", aç: "🔓", açıl: "🔓",
  show: "👁", see: "👁", eye: "👁", göster: "👁",
  you: "👤", sen: "👤",
  lock: "🔒", kilit: "🔒",
  basket: "🧺", sepet: "🧺",
};

export function stickerFor(word: string, lang: string): string | undefined {
  const key = word.toLocaleLowerCase(lang || undefined).replace(/[^\p{L}]/gu, "");
  return Object.hasOwn(STICKERS, key) ? STICKERS[key] : undefined;
}

/** Column offset in em that puts word `centre` into the middle slot. */
export function reelOffset(centre: number): number {
  return (1 - centre) * SLOT_EM;
}

/** Scale and opacity of word `index` while the reel is centred on `centre`. */
export function reelSlot(index: number, centre: number): { scale: string; opacity: number } {
  const step = index - centre;
  if (step === 0) return { scale: smearScale(1, 1), opacity: 1 };
  const scale = smearScale(SIDE_SCALE, SIDE_SCALE);
  if (step === -1) return { scale, opacity: PREVIOUS_OPACITY };
  if (step === 1) return { scale, opacity: NEXT_OPACITY };
  return { scale, opacity: 0 };
}

const columnTranslate = (centre: number) => `0em ${reelOffset(centre)}em`;

interface ReelCell {
  node: HTMLElement;
  row: HTMLElement;
  glyph: HTMLElement;
  block: HTMLElement;
  ghosts: HTMLElement[];
}

export class Reel {
  readonly element: HTMLElement;
  private readonly column: HTMLElement;
  private line: TimedLyricLine;
  private cells: ReelCell[] = [];
  private active = -2;
  private centre = 0;
  private accentOn = false;
  private motion?: gsap.core.Timeline;
  /** Rows given a blur filter and will-change during the current roll. */
  private blurred: HTMLElement[] = [];

  constructor(
    private readonly document: Document,
    line: TimedLyricLine,
    nextLine: TimedLyricLine | undefined,
    private readonly reduced: boolean,
    private readonly track: TrackLyricAnimation,
  ) {
    this.element = document.createElement("div");
    this.element.className = "lyrics-line is-reel";
    this.column = document.createElement("div");
    this.column.className = "reel-column";
    this.element.append(this.column);
    this.line = line;
    this.show(line, nextLine, 0, true);
  }

  show(line: TimedLyricLine, nextLine: TimedLyricLine | undefined, ms: number, instant = false): void {
    this.motion?.kill();
    this.rest();
    this.line = line;
    this.element.lang = line.lang;
    this.cells.forEach(({ node }) => node.remove());
    // The next line's first word waits in the bottom slot, peeking from below.
    const entries = line.words.map((text) => ({ text, lang: line.lang }));
    const peek = nextLine?.words[0];
    if (nextLine !== undefined && peek !== undefined) entries.push({ text: peek, lang: nextLine.lang });
    this.active = activeWordAt(line.timing, ms);
    this.centre = Math.max(this.active, 0);
    this.accentOn = false;
    this.cells = entries.map(({ text, lang }, index) =>
      this.buildCell(text, lang, index < line.words.length ? stickerFor(text, lang) : undefined));
    this.cells.forEach((cell, i) => this.paint(cell, reelSlot(i, this.centre)));
    Object.assign(this.column.style, { translate: columnTranslate(this.centre) });
    this.paintBlock(this.centre, false, undefined);
    if (!instant) {
      this.track(gsap.fromTo(this.element, { opacity: 0 }, {
        opacity: 1, duration: this.reduced ? REDUCED_SECONDS : REFILL_SECONDS, ease: "power1.out",
      }));
    }
  }

  /** Move the reel to the word sung at `ms`. `isAccent` says whether a word is the emphasised one. */
  progress(ms: number, instant = false, isAccent: (index: number) => boolean = () => false): void {
    const active = activeWordAt(this.line.timing, ms);
    const centre = Math.max(active, 0);
    const accent = isAccent(centre);
    if (active === this.active) {
      if (accent !== this.accentOn) this.paintBlock(centre, accent, undefined);
      return;
    }
    this.motion?.kill();
    this.rest();
    const previous = this.centre;
    this.active = active;
    this.centre = centre;
    const timeline = instant ? undefined : gsap.timeline();
    this.motion = timeline;
    this.roll(previous, centre, timeline);
    this.paintBlock(centre, accent, timeline);
    if (timeline) this.track(timeline);
  }

  fit(multiplier: number) {
    return fitLyricElement(this.element, "reel", multiplier, (size) => {
      const width = Math.max(0, ...this.cells.map(({ glyph }) => glyph.offsetWidth));
      return { w: width * 1.3 + size * 1.2, h: size * 2.5 };
    });
  }

  exit(_ms: number): void {
    this.motion?.kill();
    this.rest();
    this.track(gsap.to(this.element, { opacity: 0, duration: EXIT_SECONDS, ease: "power2.in" }),
      () => this.element.remove());
  }

  private buildCell(text: string, lang: string, sticker: string | undefined): ReelCell {
    const node = this.document.createElement("div");
    node.className = "reel-cell";
    node.setAttribute("aria-hidden", "true");
    const row = this.document.createElement("span");
    row.className = "reel-row";
    const glyph = this.document.createElement("span");
    glyph.className = "reel-glyph";
    glyph.dir = "auto";
    glyph.lang = lang;
    glyph.textContent = text;
    const block = this.document.createElement("span");
    block.className = "reel-block";
    glyph.append(block);
    const ghosts = this.reduced ? [] : GHOST_EM.map((em) => {
      const ghost = this.document.createElement("span");
      ghost.className = "reel-ghost";
      ghost.textContent = text;
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.opacity = "0";
      ghost.style.translate = `0px ${em}em`;
      return ghost;
    });
    row.append(glyph, ...ghosts);
    if (sticker !== undefined) {
      const mark = this.document.createElement("span");
      mark.className = "reel-sticker";
      mark.textContent = sticker;
      mark.setAttribute("aria-hidden", "true");
      row.append(mark);
    }
    node.append(row);
    this.column.append(node);
    return { node, row, glyph, block, ghosts };
  }

  private paint(cell: ReelCell, slot: { scale: string; opacity: number }): void {
    Object.assign(cell.node.style, { scale: slot.scale, opacity: String(slot.opacity) });
  }

  private roll(previous: number, centre: number, timeline?: gsap.core.Timeline): void {
    const offset = columnTranslate(centre);
    if (timeline && !this.reduced) {
      timeline.to(this.column.style, { translate: offset, duration: ROLL_SECONDS, ease: "expo.out" }, 0);
    } else {
      Object.assign(this.column.style, { translate: offset });
    }
    this.cells.forEach((cell, i) => {
      const before = reelSlot(i, previous);
      const after = reelSlot(i, centre);
      if (!timeline) {
        this.paint(cell, after);
        return;
      }
      if (this.reduced) {
        // Crossfade only: the slot moves are instant, the opacity eases.
        Object.assign(cell.node.style, { scale: after.scale });
        timeline.to(cell.node.style, { opacity: after.opacity, duration: REDUCED_SECONDS, ease: "power1.out" }, 0);
        return;
      }
      if (i === centre && previous !== centre) {
        this.settle(cell, before, after, STRETCH_Y, timeline);
      } else if (i === previous && i - centre === -1) {
        this.settle(cell, before, after, SQUASH_Y, timeline);
      } else {
        timeline.to(cell.node.style, { scale: after.scale, opacity: after.opacity, duration: ROLL_SECONDS, ease: "expo.out" }, 0);
      }
      if (before.opacity > 0 || after.opacity > 0) this.warp(cell, timeline);
    });
    if (timeline && !this.reduced) {
      this.blur(centre, timeline);
      this.liquid(timeline);
    }
  }

  /** The column melts: displacement peaks at the start of the roll and flows out to nothing. */
  private liquid(timeline: gsap.core.Timeline): void {
    const { displace, turbulence } = liquidFilter(this.document);
    this.column.style.filter = `url(#${LIQUID_ID})`;
    timeline.fromTo(displace, { attr: { scale: LIQUID_PX } }, { attr: { scale: 0 }, duration: LIQUID_SECONDS, ease: "expo.out" }, 0);
    timeline.fromTo(turbulence, { attr: { baseFrequency: "0.012 0.03" } },
      { attr: { baseFrequency: "0.022 0.012" }, duration: LIQUID_SECONDS, ease: "sine.out" }, 0);
    timeline.call(() => { this.column.style.filter = ""; }, [], LIQUID_SECONDS);
  }

  /** A word that changes slot stretches (entering the middle) or squashes (leaving the top), then settles. */
  private settle(cell: ReelCell, before: { scale: string }, after: { scale: string; opacity: number },
    peakY: number, timeline: gsap.core.Timeline): void {
    timeline.fromTo(cell.node.style, { scale: before.scale }, {
      scale: smearScale(1, peakY), duration: ROLL_SECONDS * 0.35, ease: "power1.out",
    }, 0);
    timeline.to(cell.node.style, {
      scale: after.scale, opacity: after.opacity, duration: ROLL_SECONDS * 0.65, ease: "expo.out",
    }, ROLL_SECONDS * 0.35);
  }

  /** Each ghost has its own width, rotation and sideways shift, so the word looks like it melts as it rolls. */
  private warp(cell: ReelCell, timeline: gsap.core.Timeline): void {
    cell.ghosts.forEach((ghost, k) => {
      timeline.fromTo(ghost.style, {
        opacity: GHOST_OPACITY[k],
        scale: smearScale(GHOST_SCALE_X[k], STRETCH_Y),
        rotate: `${GHOST_ROTATE_DEG[k]}deg`,
        translate: `${GHOST_SHIFT_PX[k]}px ${GHOST_EM[k]}em`,
      }, {
        opacity: 0,
        scale: "1 1",
        rotate: "0deg",
        translate: `0px ${GHOST_EM[k]}em`,
        duration: SETTLE_SECONDS,
        ease: "expo.out",
      }, k * GHOST_STAGGER);
    });
  }

  /** Blur the three slot words during the roll, and drop the will-change hint once it has settled. */
  private blur(centre: number, timeline: gsap.core.Timeline): void {
    const rows: HTMLElement[] = [];
    for (let i = Math.max(0, centre - 1); i <= Math.min(this.cells.length - 1, centre + 1); i++) {
      rows.push(this.cells[i].row);
    }
    this.blurred = rows;
    for (const row of rows) {
      row.style.willChange = "filter";
      timeline.fromTo(row.style, { filter: `blur(${BLUR_PX}px)` }, {
        filter: "blur(0px)", duration: SETTLE_SECONDS, ease: "expo.out",
      }, 0);
    }
    timeline.call(() => this.restBlur(), [], SETTLE_SECONDS);
  }

  /** Remove any blur or will-change left by a roll that was killed or has finished. */
  private rest(): void {
    this.column.style.filter = "";
    this.restBlur();
  }

  private restBlur(): void {
    for (const row of this.blurred) {
      row.style.filter = "";
      row.style.willChange = "";
    }
    this.blurred = [];
  }

  /** The sung word is the one that carries the accent block, which wipes in from the left. */
  private paintBlock(centre: number, accent: boolean, timeline?: gsap.core.Timeline): void {
    this.accentOn = accent;
    this.cells.forEach((cell, i) => {
      const current = i === centre;
      const on = accent && current;
      if (current) cell.node.dataset.current = ""; else delete cell.node.dataset.current;
      if (on) cell.node.dataset.accent = ""; else delete cell.node.dataset.accent;
      if (on && timeline && !this.reduced) {
        timeline.fromTo(cell.block.style, { scale: "0 1" }, {
          scale: "1 1", duration: BLOCK_SECONDS, ease: "power2.out",
        }, 0);
      } else {
        cell.block.style.scale = on ? "1 1" : "0 1";
      }
    });
  }
}
