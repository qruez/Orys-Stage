import { gsap } from "gsap";
import { Flip } from "gsap/Flip";
import { onLangChange, t } from "../i18n";
import type { QueueItem } from "../ipc";

gsap.registerPlugin(Flip);

/**
 * "Up next": the next songs of Spotify's queue as a glass list above the now-playing card.
 *
 * The rows are plain DOM; GSAP Flip carries the motion. When the queue moves on, the song that
 * just started leaves upwards, the others glide up one place and a new one rises in at the
 * foot, all in one pass. A row is kept by its song, so a refresh that changes nothing moves
 * nothing. Text keeps the language and script of the song: `dir="auto"` lets Arabic or Hebrew
 * titles run right to left, and the avatar is the first grapheme, never the first code unit.
 * Only translate, scale and opacity animate (compositor), and reduced motion gets a plain fade.
 */

/** How many songs the panel shows. */
export const VISIBLE = 5;

/** A stable id for a song: titles repeat, so a second copy gets a suffix. */
export function rowKeys(items: readonly QueueItem[]): string[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = `${item.title}\u0001${item.artists.join("\u0002")}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}\u0003${count}`;
  });
}

const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

/** The first character the way a reader sees it (an emoji or a letter with marks is one). */
export function firstGrapheme(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "♪";
  const first = segmenter ? segmenter.segment(trimmed)[Symbol.iterator]().next().value?.segment : [...trimmed][0];
  return (first ?? "♪").toLocaleUpperCase();
}

/** A calm hue from the title, so the same song always gets the same colour. */
export function hueOf(text: string): number {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash % 360;
}

export class QueuePanel {
  readonly element: HTMLElement;
  private readonly list: HTMLElement;
  private readonly heading: HTMLElement;
  private readonly rows = new Map<string, HTMLLIElement>();
  private shown: string[] = [];
  private flip: gsap.core.Timeline | gsap.core.Tween | null = null;
  private readonly motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

  constructor(box: HTMLElement) {
    const doc = box.ownerDocument;
    this.element = doc.createElement("section");
    this.element.className = "queue-panel";
    this.element.dataset.empty = "";
    this.heading = doc.createElement("h2");
    this.heading.className = "qp-title";
    this.list = doc.createElement("ol");
    this.list.className = "qp-list";
    this.element.append(this.heading, this.list);
    this.retitle();
    onLangChange(() => this.retitle());
    box.append(this.element);
  }

  private retitle(): void {
    this.heading.textContent = t("queue.title");
    this.element.setAttribute("aria-label", t("queue.label"));
  }

  private make(item: QueueItem): HTMLLIElement {
    const doc = this.element.ownerDocument;
    const row = doc.createElement("li");
    row.className = "qp-row";
    const cover = doc.createElement("span");
    cover.className = "qp-cover";
    cover.setAttribute("aria-hidden", "true");
    cover.style.setProperty("--hue", String(hueOf(item.title)));
    const letter = doc.createElement("span");
    letter.className = "qp-letter";
    letter.textContent = firstGrapheme(item.title);
    cover.append(letter);
    const text = doc.createElement("span");
    text.className = "qp-text";
    const song = doc.createElement("span");
    song.className = "qp-song";
    song.dir = "auto";
    song.textContent = item.title;
    song.title = item.title;
    const artist = doc.createElement("span");
    artist.className = "qp-artist";
    artist.dir = "auto";
    artist.textContent = item.artists.join(", ");
    text.append(song, artist);
    row.append(cover, text);
    this.paint(row, item.cover);
    return row;
  }

  /** Lays a found cover over the letter; the picture fades in once it has loaded. */
  private paint(row: HTMLElement, url: string | null | undefined): void {
    const holder = row.querySelector<HTMLElement>(".qp-cover");
    if (!holder || !url || holder.dataset.art === url) return;
    holder.dataset.art = url;
    const image = row.ownerDocument.createElement("img");
    image.className = "qp-art";
    image.alt = "";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("load", () => image.setAttribute("data-ready", ""), { once: true });
    image.addEventListener("error", () => image.remove(), { once: true });
    holder.querySelector(".qp-art")?.remove();
    holder.append(image);
    image.src = url;
  }

  /** Shows these songs (the first VISIBLE). An empty list folds the panel away. */
  set(items: readonly QueueItem[]): void {
    const visible = items.slice(0, VISIBLE);
    const keys = rowKeys(visible);
    // A cover that turned up later goes onto the row that is already there.
    keys.forEach((key, i) => {
      const row = this.rows.get(key);
      if (row) this.paint(row, visible[i].cover);
    });
    if (keys.length === this.shown.length && keys.every((key, i) => key === this.shown[i])) return;
    this.flip?.progress(1);
    const duration = this.motion?.matches ? 0 : 1;
    const wanted = new Set(keys);
    const staying = [...this.rows].filter(([key]) => wanted.has(key)).map(([, row]) => row);
    const leaving = [...this.rows].filter(([key]) => !wanted.has(key));
    const heldHeight = this.list.offsetHeight;

    // Before anything moves: where the staying rows are, and where each leaving row stands.
    const state = Flip.getState(staying, { props: "opacity" });
    const spots = leaving.map(([, row]) => ({ row, top: row.offsetTop, left: row.offsetLeft, width: row.offsetWidth }));

    const entering: HTMLLIElement[] = [];
    keys.forEach((key, i) => {
      let row = this.rows.get(key);
      if (!row) {
        row = this.make(visible[i]);
        this.rows.set(key, row);
        entering.push(row);
      }
      this.list.append(row);
    });
    // A leaving row steps out of the flow where it stands, so the others close the gap by gliding.
    for (const { row, top, left, width } of spots) {
      row.dataset.leaving = "";
      Object.assign(row.style, { position: "absolute", top: `${top}px`, left: `${left}px`, width: `${width}px` });
    }
    for (const [key] of leaving) this.rows.delete(key);
    this.shown = keys;
    this.element.toggleAttribute("data-empty", keys.length === 0);
    // The list keeps the taller of its two heights until the end: the panel hangs from the card,
    // so a list that shrinks early would drag the rows down with it.
    this.list.style.minBlockSize = `${Math.max(heldHeight, this.list.offsetHeight)}px`;

    const first = heldHeight === 0 && staying.length === 0;
    const tl = gsap.timeline({ onComplete: () => this.list.style.removeProperty("min-block-size") });
    if (staying.length > 0) {
      tl.add(Flip.from(state, { duration: 0.75 * duration, ease: "power3.inOut", scale: false, overwrite: true }), 0);
    }
    if (leaving.length > 0) {
      tl.to(
        spots.map(({ row }) => row),
        {
          autoAlpha: 0,
          y: -14,
          scale: 0.97,
          duration: 0.4 * duration,
          ease: "power2.in",
          onComplete: () => spots.forEach(({ row }) => row.remove()),
        },
        0,
      );
    }
    if (entering.length > 0) {
      tl.fromTo(
        entering,
        { autoAlpha: 0, y: first ? 14 : 16, scale: 0.97 },
        {
          autoAlpha: 1,
          y: 0,
          scale: 1,
          duration: 0.65 * duration,
          ease: "expo.out",
          stagger: (first ? 0.07 : 0.05) * duration,
          clearProps: "transform,opacity,visibility",
        },
        (first ? 0 : 0.25) * duration,
      );
    }
    this.flip = tl;
  }

  /** Nothing is playing or Spotify is closed. */
  clear(): void {
    this.set([]);
  }
}
