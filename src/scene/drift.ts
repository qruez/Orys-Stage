import { gsap } from "gsap";
import { fitLyricElement } from "./lyricFit";
import { activeWordAt, type TimedLyricLine, type TrackLyricAnimation } from "./motionStyle";
import { fadeTrail, smearScale, STREAK_DURATION, trailTranslate, type StreakDirection } from "./streak";

/** The sung word is large and centred. Words already sung stack above it, shrinking and dimming. */
const POSES = [
  { y: 0, scale: 1, opacity: 1 },
  { y: -1.05, scale: 0.38, opacity: 0.5 },
  { y: -1.75, scale: 0.3, opacity: 0.28 },
  { y: -1.75, scale: 0.3, opacity: 0 },
];
/** Words are only visible while they are the sung word or one of the two before it. */
const SHOWN_SLOTS = 2;
const SLIDE_SECONDS = 0.22;
const EXIT_SECONDS = 0.14;
const REDUCED_SECONDS = 0.25;
/** A line that starts this soon after the last word keeps its final two words on screen. */
const CARRY_GAP_MS = 1500;
const SMEAR_EM = 1.4;
const SMEAR_STRETCH = 3.2;
const SMEAR_SQUASH = 0.9;
const EXIT_STRETCH = 2.6;

const side = (index: number): StreakDirection => (index % 2 ? 1 : -1);
const translate = (x: number, y: number) => `${Number(x.toFixed(3))}em calc(${y} * var(--drift-step))`;
const uniform = (scale: number) => smearScale(scale, scale);

export function driftLayout(index: number, active: number) {
  const slot = active - index;
  if (slot < 0) return undefined;
  const pose = POSES[Math.min(slot, POSES.length - 1)];
  return { ...pose, slot, x: side(index) * 0.6 };
}

interface DriftWord {
  node: HTMLElement;
  grey: HTMLElement;
  pink: HTMLElement;
  ghosts: HTMLElement[];
  index: number;
}

export class Drift {
  readonly element: HTMLElement;
  private line: TimedLyricLine;
  private preview?: TimedLyricLine;
  /** Words on screen for the sung line, led by up to two words carried over from the line before. */
  private words: DriftWord[] = [];
  private lead = 0;
  private upcoming: DriftWord[] = [];
  private visible = new Set<DriftWord>();
  private active = -2;
  private motion?: gsap.core.Timeline;
  private lineExit?: gsap.core.Timeline;
  private leaving: DriftWord[] = [];

  constructor(
    private readonly document: Document,
    line: TimedLyricLine,
    nextLine: TimedLyricLine | undefined,
    private readonly reduced: boolean,
    private readonly track: TrackLyricAnimation,
  ) {
    this.element = document.createElement("div");
    this.element.className = "lyrics-line is-drift";
    this.line = line;
    this.show(line, nextLine, 0, true);
  }

  show(line: TimedLyricLine, nextLine: TimedLyricLine | undefined, _ms: number, instant = false): void {
    this.motion?.kill();
    const promoted = this.preview === line ? this.upcoming : [];
    const carried = !instant && promoted.length > 0 && this.carriesOver(line) ? this.words.slice(-2) : [];
    this.finishLine(instant, carried);
    this.upcoming.filter((word) => !promoted.includes(word)).forEach(({ node }) => node.remove());
    const start = promoted[0]?.index ?? 0;
    const built = line.words.map((text, i) => promoted[i] ?? this.buildWord(text, start + i, line.lang));
    this.lead = carried.length;
    this.words = [...carried, ...built];
    this.preview = nextLine;
    this.upcoming = nextLine?.words.slice(0, 2).map((text, i) =>
      this.buildWord(text, start + line.words.length + i, nextLine.lang)) ?? [];
    this.line = line;
    this.visible = new Set(carried);
    this.active = -2;
    this.element.lang = line.lang;
  }

  private carriesOver(line: TimedLyricLine): boolean {
    const end = this.line.timing.at(-1)?.end;
    const start = line.timing[0]?.start;
    return end !== undefined && start !== undefined && start - end < CARRY_GAP_MS;
  }

  private buildWord(text: string, index: number, lang: string): DriftWord {
    const node = this.document.createElement("span");
    node.className = "drift-word";
    node.dir = "auto";
    node.lang = lang;
    node.style.opacity = "0";
    node.style.scale = uniform(0.3);
    node.style.translate = translate(side(index) * 0.6, -2.7);
    node.setAttribute("aria-hidden", "true");
    const layers = this.document.createElement("span");
    layers.className = "drift-layers";
    const layer = (name: string) => {
      const label = this.document.createElement("span");
      label.className = name;
      label.textContent = text;
      layers.append(label);
      return label;
    };
    const grey = layer("drift-label");
    grey.style.opacity = "1";
    const pink = layer("drift-pink");
    pink.style.opacity = "0";
    pink.setAttribute("aria-hidden", "true");
    const ghosts = this.reduced ? [] : [0, 1].map((k) => {
      const ghost = layer("drift-ghost");
      ghost.style.translate = trailTranslate(side(index), k);
      ghost.style.opacity = "0";
      ghost.setAttribute("aria-hidden", "true");
      return ghost;
    });
    node.append(layers);
    this.element.append(node);
    return { node, grey, pink, ghosts, index };
  }

  fit(multiplier: number) {
    const words = [...this.words, ...this.upcoming];
    return fitLyricElement(this.element, "drift", multiplier, (size) => {
      const width = Math.max(0, ...words.map(({ grey }) => grey.offsetWidth));
      const height = Math.max(size, ...words.map(({ grey }) => grey.offsetHeight));
      return { w: width * 1.35 + size * 1.2, h: height * 2.5 };
    });
  }

  progress(ms: number, instant = false): void {
    const active = activeWordAt(this.line.timing, ms);
    if (active === this.active) return;
    this.motion?.kill();
    this.active = active;
    const timeline = this.motion = instant ? undefined : gsap.timeline({
      defaults: { duration: SLIDE_SECONDS, ease: "expo.out" },
    });
    const animate = (style: CSSStyleDeclaration, vars: gsap.TweenVars) => {
      if (timeline) timeline.to(style, vars, 0);
      else Object.assign(style, vars);
    };
    const sung = (this.words[this.lead]?.index ?? 0) + active;
    const stream = [...this.words, ...this.upcoming];
    const next = new Set(stream.filter(({ index }) => {
      const slot = sung - index;
      return slot >= 0 && slot <= SHOWN_SLOTS;
    }));
    for (const word of new Set([...this.visible, ...next])) {
      const { node, grey, pink, ghosts, index } = word;
      const state = next.has(word) ? driftLayout(index, sung) : undefined;
      if (!state) {
        animate(node.style, { opacity: 0 });
        node.setAttribute("aria-hidden", "true");
        delete node.dataset.slot;
        continue;
      }
      const entering = node.dataset.slot === undefined;
      node.dataset.slot = String(state.slot);
      node.setAttribute("aria-hidden", String(state.slot !== 0));
      const centred = this.reduced && state.slot === 0;
      const geometry = centred
        ? { translate: translate(0, 0), scale: uniform(1) }
        : { translate: translate(state.x, state.y), scale: uniform(state.scale) };
      const opacity = this.reduced && state.slot > 0 ? 0 : state.opacity;
      if (!timeline) {
        Object.assign(node.style, { ...geometry, opacity });
      } else if (this.reduced) {
        Object.assign(node.style, geometry);
        timeline.to(node.style, { opacity, duration: REDUCED_SECONDS }, 0);
      } else if (entering) {
        timeline.fromTo(node.style, {
          translate: translate(state.x - side(index) * SMEAR_EM, 0),
          scale: smearScale(SMEAR_STRETCH, SMEAR_SQUASH),
          opacity: 0.5,
        }, { ...geometry, opacity, duration: STREAK_DURATION, ease: "expo.out" }, 0);
        fadeTrail(timeline, ghosts, 0);
      } else {
        timeline.to(node.style, { ...geometry, opacity }, 0);
      }
      animate(grey.style, { opacity: 0 });
      animate(pink.style, { opacity: 1 });
    }
    this.visible = next;
    if (timeline) this.track(timeline);
  }

  exit(_ms: number): void {
    this.motion?.kill();
    this.upcoming.forEach(({ node }) => node.remove());
    this.finishLine(false, [], () => this.element.remove());
  }

  /**
   * Retire the sung word with a horizontal smear, fade out the other visible words, and drop every
   * word that is not in `keep`. Instant changes and changes with no sung word remove everything at once.
   */
  private finishLine(instant: boolean, keep: readonly DriftWord[], onComplete?: () => void): void {
    this.lineExit?.kill();
    this.lineExit = undefined;
    this.leaving.forEach(({ node }) => node.remove());
    this.leaving = [];
    const sung = instant || keep.length > 0 || this.active < 0 ? undefined : this.words[this.lead + this.active];
    const others = this.words.filter((word) => word !== sung && !keep.includes(word));
    if (!sung) {
      others.forEach(({ node }) => node.remove());
      onComplete?.();
      return;
    }
    sung.node.setAttribute("aria-hidden", "true");
    delete sung.node.dataset.slot;
    const timeline = this.lineExit = gsap.timeline({ defaults: { duration: EXIT_SECONDS, ease: "power2.in" } });
    timeline.to(sung.node.style, {
      opacity: 0,
      ...(this.reduced ? {} : {
        translate: translate(side(sung.index) * 0.6 + 1.2, -0.9),
        scale: smearScale(EXIT_STRETCH),
      }),
    }, 0);
    if (!this.reduced) {
      sung.ghosts.forEach((ghost, k) => { ghost.style.translate = trailTranslate(1, k); });
      fadeTrail(timeline, sung.ghosts, 0);
    }
    others.forEach(({ node }) => timeline.to(node.style, { opacity: 0 }, 0));
    const retired = [sung, ...others];
    this.leaving = retired;
    this.track(timeline, () => {
      retired.forEach(({ node }) => node.remove());
      onComplete?.();
    });
  }
}
