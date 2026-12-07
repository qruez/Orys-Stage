import { fitLyricElement } from "./lyricFit";

/**
 * Constellation lyrics: every word of a line becomes a star scattered over the lyrics area.
 * When a word is sung its star lights up, its word grows bright and large, and a thin line is
 * drawn to it from the star before. The word before shrinks back to a small dim label that
 * stays, so the line ends as a little map of itself. The next line starts a new map.
 *
 * `constellationLayout` is the placement (pure, repeatable for the same line); `Constellation` is
 * the elements. Only scale, rotate, translate and opacity move, so the compositor does the work.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Layout {
  /** One point per word, both 0..1 of the lyrics area. */
  points: Point[];
  /** Lines to draw as `[earlier, later]` word indices; each is drawn when `later` is sung. */
  links: [number, number][];
}

/** The same text always gives the same number, so a line is laid out the same way each time. */
export function constellationSeed(text: string, index: number): number {
  let hash = 2166136261 ^ index;
  for (const char of text) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
  return hash >>> 0;
}

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MARGIN_X = 0.07;
const MARGIN_Y = 0.16;
const BAND_WIDTH = 0.55;

/**
 * Spreads `count` stars over the area: they run left to right in order, climbing and dropping
 * by turns, and are pushed apart until none sits on top of another. A line is drawn between
 * neighbours, and now and then one back to a star three before, so loops form.
 */
export function constellationLayout(count: number, seed: number): Layout {
  const next = random(seed);
  const points: Point[] = [];
  let y = 0.3 + 0.4 * next();
  let up = next() > 0.5;
  // Each line is born in one of three bands across the area, so a new constellation lands elsewhere.
  const band = 0.05 + (seed % 3) * 0.2;
  for (let i = 0; i < count; i++) {
    const along = count === 1 ? 0.5 : i / (count - 1);
    const x = band + BAND_WIDTH * along + (next() - 0.5) * (0.5 / Math.max(count, 2));
    y += (up ? -1 : 1) * (0.18 + 0.3 * next());
    if (y < MARGIN_Y || y > 1 - MARGIN_Y) {
      up = !up;
      y = Math.min(1 - MARGIN_Y, Math.max(MARGIN_Y, y));
    } else if (next() > 0.55) {
      up = !up;
    }
    points.push({ x, y });
  }
  // Push apart: the area is wide and flat, so a vertical gap counts more than a horizontal one.
  const gap = Math.min(0.2, 0.55 / Math.sqrt(Math.max(count, 1)));
  for (let pass = 0; pass < 24; pass++) {
    for (let a = 0; a < count; a++) {
      for (let b = a + 1; b < count; b++) {
        const dx = (points[b].x - points[a].x) * 0.6;
        const dy = points[b].y - points[a].y;
        const distance = Math.hypot(dx, dy);
        if (distance >= gap || distance === 0) continue;
        const push = (gap - distance) / 2;
        const ux = dx / distance;
        const uy = dy / distance;
        points[a].x -= (ux * push) / 0.6;
        points[a].y -= uy * push;
        points[b].x += (ux * push) / 0.6;
        points[b].y += uy * push;
      }
    }
    for (const point of points) {
      point.x = Math.min(1 - MARGIN_X, Math.max(MARGIN_X, point.x));
      point.y = Math.min(1 - MARGIN_Y, Math.max(MARGIN_Y, point.y));
    }
  }
  const links: [number, number][] = [];
  for (let i = 1; i < count; i++) {
    links.push([i - 1, i]);
    if (i >= 3 && i % 3 === 0) links.push([i - 3, i]);
  }
  return { points, links };
}

interface LinkElement {
  element: HTMLElement;
  earlier: number;
  later: number;
}

export class Constellation {
  readonly element: HTMLElement;
  /** The star-and-word of each word of the line, in order. */
  readonly nodes: HTMLElement[] = [];
  private readonly layout: Layout;
  private links: LinkElement[] = [];
  private lit = new Set<number>();
  private active = -1;

  constructor(document: Document, words: readonly string[], seed: number, language: string) {
    this.layout = constellationLayout(words.length, seed);
    this.element = document.createElement("div");
    this.element.classList.add("lyrics-line", "is-constellation");
    this.element.lang = language;
    words.forEach((text, i) => {
      const node = document.createElement("span");
      node.className = "lyrics-word qs-node";
      node.dataset.i = String(i);
      node.style.left = `${(this.layout.points[i].x * 100).toFixed(2)}%`;
      node.style.top = `${(this.layout.points[i].y * 100).toFixed(2)}%`;
      const glow = document.createElement("i");
      glow.className = "qs-glow";
      const star = document.createElement("i");
      star.className = "qs-star";
      const label = document.createElement("span");
      label.className = "qs-label";
      label.textContent = text;
      label.dataset.text = text;
      label.dir = "auto";
      node.append(glow, star, label);
      this.nodes.push(node);
    });
    this.element.append(...this.nodes);
  }

  fit(multiplier: number) {
    const labels = this.nodes.map((node) => node.querySelector<HTMLElement>(".qs-label")!);
    const fit = fitLyricElement(this.element, "constellation", multiplier, (size) => ({
      w: Math.max(size * 1.6, ...labels.map((label) => label.offsetWidth * 1.45 + size * 0.12)),
      h: size * 1.6 + Math.max(0, ...labels.map((label) => label.offsetHeight * 1.45)),
    }), true);
    this.place();
    return fit;
  }

  /** Inset each star by the space its enlarged label needs, then redraw the existing links. */
  place(): void {
    const { clientWidth: width, clientHeight: height } = this.element;
    const size = Number.parseFloat(this.element.style.fontSize) || 0;
    const points = this.layout.points.map(({ x, y }, i) => {
      const node = this.nodes[i];
      const label = node.querySelector<HTMLElement>(".qs-label")!;
      const pad = Math.max(size * 0.8, label.offsetWidth * 0.725 + size * 0.06);
      const bottom = size * 0.92 + label.offsetHeight * 1.45;
      const point = {
        x: pad + x * Math.max(0, width - pad * 2),
        y: size * 0.68 + y * Math.max(0, height - size * 0.68 - bottom),
      };
      node.style.left = `${point.x}px`;
      node.style.top = `${point.y}px`;
      return point;
    });
    if (!this.links.length) this.links = this.layout.links.map(([earlier, later]) => {
      const element = this.element.ownerDocument.createElement("i");
      element.className = "qs-link";
      this.element.prepend(element);
      return { element, earlier, later };
    });
    for (const { element, earlier, later } of this.links) {
      const a = points[earlier];
      const b = points[later];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      element.style.left = `${a.x}px`;
      element.style.top = `${a.y}px`;
      element.style.inlineSize = `${Math.hypot(dx, dy).toFixed(1)}px`;
      element.style.rotate = `${Math.atan2(dy, dx)}rad`;
    }
  }

  /**
   * Lights the stars of these words (indices of the line). The last one becomes the bright one;
   * the one before it settles into a dim label. The motion is CSS (src/styles/wallpaper.css):
   * a star turns up, its word fades in, the line to it is drawn. Words sung together follow each
   * other 80 ms apart. With `instant` everything is just set, with no motion.
   */
  reveal(indices: readonly number[], instant: boolean): void {
    let order = 0;
    for (const i of indices) {
      const node = this.nodes[i];
      if (!node || this.lit.has(i)) continue;
      this.lit.add(i);
      const previous = this.nodes[this.active];
      previous?.classList.remove("is-active");
      previous?.classList.add("is-past");
      node.classList.add("is-active");
      this.active = i;
      const delay = instant ? 0 : order++ * 80;
      const drawn = this.links.filter((link) => link.later === i).map((link) => link.element);
      for (const part of [node, ...drawn]) {
        part.style.transitionDelay = `${delay}ms`;
        part.toggleAttribute("data-instant", instant);
      }
      node.classList.add("is-lit");
      for (const link of drawn) link.classList.add("is-drawn");
      if (instant) {
        // Set without motion, then let normal transitions work again from the next frame.
        const parts = [node, ...drawn];
        requestAnimationFrame(() => requestAnimationFrame(() => parts.forEach((part) => part.removeAttribute("data-instant"))));
      }
    }
  }
}
