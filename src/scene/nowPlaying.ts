import { gsap } from "gsap";
import { Flip } from "gsap/Flip";
import { onLangChange, t, type Key } from "../i18n";

gsap.registerPlugin(Flip);

/**
 * "Now playing" card: a liquid-glass notification with the album cover, title, artist, a
 * progress line and the time. Pressing it opens the player: a seekable line, previous /
 * play / next, a volume slider and a search button. It folds back after a few idle seconds.
 *
 * Everything is plain DOM and CSS (wallpaper.css, ".now-playing") with GSAP for the motion:
 * Flip morphs the card between its two sizes, a stagger brings the controls in. The progress
 * line moves with `scale` (compositor only); the time text is written only when the second
 * changes. Controls use pointer events only (no native inputs): on the desktop the wallpaper
 * never receives real mouse input, so src/scene/desktopPointer.ts replays it as pointer events.
 */
export interface TrackInfo {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
}

/** What the card's buttons ask the app to do. */
export interface PlayerActions {
  toggle(): void;
  next(): void;
  previous(): void;
  seek(positionMs: number): void;
  volume(level: number): void;
  search(): void;
  /** The card opened or folded; the volume is worth reading when it opens. */
  opened?(open: boolean): void;
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

/** Folds back this long after the last touch. */
const FOLD_MS = 9000;

const ICONS = {
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 5.5v13" /><path class="fill" d="M18.5 6.4v11.2a.7.7 0 0 1-1.1.57l-7.8-5.6a.7.7 0 0 1 0-1.14l7.8-5.6a.7.7 0 0 1 1.1.57Z" /></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.5 5.5v13" /><path class="fill" d="M5.5 6.4v11.2a.7.7 0 0 0 1.1.57l7.8-5.6a.7.7 0 0 0 0-1.14L6.6 5.83a.7.7 0 0 0-1.1.57Z" /></svg>',
  play: '<svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M8 5.7v12.6a.8.8 0 0 0 1.2.69l10.1-6.3a.8.8 0 0 0 0-1.38L9.2 5.01A.8.8 0 0 0 8 5.7Z" /></svg>',
  pause: '<svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5.5v13M15.5 5.5v13" /></svg>',
  volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4H4Z" /><path d="M15.5 9.2a4 4 0 0 1 0 5.6M17.9 6.7a7.5 7.5 0 0 1 0 10.6" /></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.5" /><path d="M15 15l4.5 4.5" /></svg>',
};

/** A slider made of one element and pointer events (see the class comment). */
class Track {
  private active = false;

  constructor(
    readonly element: HTMLElement,
    private readonly fill: HTMLElement,
    private readonly onInput: (value: number) => void,
    private readonly onCommit: (value: number) => void,
  ) {
    element.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.active = true;
      element.dataset.dragging = "";
      try {
        element.setPointerCapture(e.pointerId);
      } catch {
        // Replayed desktop pointers have no capture: the replay keeps the target itself.
      }
      this.move(e);
    });
    element.addEventListener("pointermove", (e) => this.active && this.move(e));
    const end = (e: PointerEvent) => {
      if (!this.active) return;
      this.active = false;
      delete element.dataset.dragging;
      this.onCommit(this.read(e));
    };
    element.addEventListener("pointerup", end);
    element.addEventListener("pointercancel", end);
  }

  get dragging(): boolean {
    return this.active;
  }

  private read(e: PointerEvent): number {
    const box = this.element.getBoundingClientRect();
    return box.width > 0 ? Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) : 0;
  }

  private move(e: PointerEvent): void {
    const value = this.read(e);
    this.show(value);
    this.onInput(value);
  }

  show(value: number): void {
    this.fill.style.scale = `${value} 1`;
    this.element.setAttribute("aria-valuenow", String(Math.round(value * 100)));
  }
}

export class NowPlaying {
  readonly element: HTMLElement;
  /** Set by the app; the buttons call these. */
  actions: PlayerActions | null = null;
  private readonly cover: HTMLImageElement;
  private readonly title: HTMLElement;
  private readonly artist: HTMLElement;
  private readonly elapsed: HTMLElement;
  private readonly total: HTMLElement;
  private readonly toggleButton: HTMLElement;
  private readonly more: HTMLElement;
  private readonly progress: Track;
  private readonly volume: Track;
  private wantOpen = false;
  private durationMs = 0;
  private shownSecond = -1;
  private coverRequest = 0;
  private foldTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  private tween: gsap.core.Timeline | null = null;

  constructor(box: HTMLElement) {
    const doc = box.ownerDocument;
    const el = <T extends HTMLElement>(tag: string, className: string, parent?: HTMLElement): T => {
      const node = doc.createElement(tag) as T;
      node.className = className;
      parent?.append(node);
      return node;
    };
    const button = (className: string, label: Key, hit: string, icons: string, parent: HTMLElement) => {
      const b = el<HTMLButtonElement>("button", `np-button ${className}`, parent);
      b.type = "button";
      b.dataset.i18nAttr = `aria-label:${label}`;
      b.setAttribute("aria-label", t(label));
      b.dataset.hit = hit;
      b.innerHTML = icons;
      return b;
    };

    this.element = el("figure", "now-playing");
    this.element.dataset.state = "idle";
    this.element.dataset.open = "false";
    this.element.dataset.hit = "card";

    const top = el("div", "np-top", this.element);
    this.cover = el<HTMLImageElement>("img", "now-playing-cover", top);
    this.cover.alt = "";
    this.cover.decoding = "async";
    const text = el("figcaption", "now-playing-text", top);
    this.title = el("p", "now-playing-title", text);
    this.artist = el("p", "now-playing-artist", text);

    const bar = el("div", "now-playing-bar", this.element);
    bar.setAttribute("role", "slider");
    bar.dataset.i18nAttr = "aria-label:player.seek";
    bar.setAttribute("aria-label", t("player.seek"));
    bar.dataset.hit = "seek";
    const fill = el("div", "now-playing-fill", bar);
    const times = el("p", "now-playing-time", this.element);
    this.elapsed = el("span", "", times);
    this.total = el("span", "", times);

    this.more = el("div", "np-more", this.element);
    const transport = el("div", "np-transport", this.more);
    button("", "player.previous", "prev", ICONS.prev, transport);
    this.toggleButton = button("is-main", "player.pause", "toggle", ICONS.play + ICONS.pause, transport);
    // Its label depends on the playback state, so it is relabelled by hand on a language switch.
    delete this.toggleButton.dataset.i18nAttr;
    onLangChange(() => {
      const playing = this.toggleButton.dataset.playing !== "false";
      this.toggleButton.setAttribute("aria-label", t(playing ? "player.pause" : "player.play"));
    });
    button("", "player.next", "next", ICONS.next, transport);
    const row = el("div", "np-row", this.more);
    const speaker = el("span", "np-icon", row);
    speaker.innerHTML = ICONS.volume;
    const level = el("div", "np-volume", row);
    level.setAttribute("role", "slider");
    level.dataset.i18nAttr = "aria-label:player.volume";
    level.setAttribute("aria-label", t("player.volume"));
    level.dataset.hit = "volume";
    const levelFill = el("div", "np-volume-fill", level);
    button("is-search", "player.search", "search", ICONS.search, row);

    this.progress = new Track(
      bar,
      fill,
      (value) => {
        this.touch();
        this.elapsed.textContent = formatTime(value * this.durationMs);
      },
      (value) => this.actions?.seek(Math.round(value * this.durationMs)),
    );
    this.volume = new Track(level, levelFill, (value) => {
      this.touch();
      this.actions?.volume(value);
    }, () => undefined);

    this.element.addEventListener("click", (e) => {
      const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-hit]")?.dataset.hit;
      if (hit === "card" || hit === undefined || hit === "") return;
      this.touch();
      if (hit === "toggle") this.actions?.toggle();
      else if (hit === "next") this.actions?.next();
      else if (hit === "prev") this.actions?.previous();
      else if (hit === "search") this.actions?.search();
    });
    // A press on the top row (not on a control) opens or folds the card.
    top.addEventListener("click", () => this.setOpen(!this.isOpen));
    // Anything else pressed on the wallpaper folds it.
    doc.addEventListener("pointerdown", (e) => {
      if (this.isOpen && !this.element.contains(e.target as Node)) this.setOpen(false);
    });

    box.append(this.element);
  }

  /** What the card is heading for: it flips at once, the glass follows the animation. */
  get isOpen(): boolean {
    return this.wantOpen;
  }

  /** Opens or folds the player part. Flip morphs the glass; the controls stagger in. */
  setOpen(open: boolean): void {
    if (open === this.isOpen || (open && this.element.dataset.state === "idle")) return;
    this.wantOpen = open;
    this.tween?.kill();
    clearTimeout(this.foldTimer);
    const items = [...this.more.children];
    const duration = this.motion?.matches ? 0 : 1;
    const morph = () => {
      const state = Flip.getState(this.element, { props: "borderRadius" });
      this.element.dataset.open = String(open);
      Flip.from(state, { duration: 0.62 * duration, ease: "power4.out", scale: false, overwrite: true });
    };
    if (open) {
      morph();
      this.tween = gsap
        .timeline()
        .fromTo(
          items,
          { autoAlpha: 0, y: 12, scale: 0.96 },
          { autoAlpha: 1, y: 0, scale: 1, duration: 0.5 * duration, ease: "back.out(1.5)", stagger: 0.06 * duration, clearProps: "transform,visibility" },
          0.1 * duration,
        );
      this.touch();
    } else {
      this.tween = gsap
        .timeline()
        .to(items, { autoAlpha: 0, y: 8, duration: 0.16 * duration, ease: "power2.in", stagger: 0.02 * duration })
        .add(morph)
        .set(items, { clearProps: "all" });
    }
    this.actions?.opened?.(open);
  }

  /** Any touch keeps the card open a little longer. */
  private touch(): void {
    clearTimeout(this.foldTimer);
    if (this.isOpen) this.foldTimer = setTimeout(() => this.setOpen(false), FOLD_MS);
  }

  /** Shows the volume read from Spotify (0 to 1), unless the user is dragging it. */
  setVolume(level: number): void {
    if (!this.volume.dragging) this.volume.show(level);
  }

  setTrack(track: TrackInfo): void {
    this.title.textContent = track.title;
    this.artist.textContent = track.artist;
    this.title.title = track.title;
    this.durationMs = track.durationMs;
    this.total.textContent = formatTime(track.durationMs);
    this.shownSecond = -1;
    this.setPosition(0);
    this.element.dataset.state = "playing";
  }

  /** Swaps the cover once the new image has decoded, so it never flashes empty. */
  async setCover(url: string | null): Promise<void> {
    const request = ++this.coverRequest;
    if (!url) {
      this.cover.removeAttribute("src");
      this.element.toggleAttribute("data-no-cover", true);
      return;
    }
    const next = new Image();
    next.src = url;
    await next.decode();
    if (request !== this.coverRequest) return;
    this.cover.src = url;
    this.element.toggleAttribute("data-no-cover", false);
    this.cover.animate([{ opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1 }], {
      duration: 420,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
    });
  }

  setPosition(positionMs: number): void {
    if (this.progress.dragging) return;
    const progress = this.durationMs > 0 ? Math.min(1, Math.max(0, positionMs / this.durationMs)) : 0;
    this.progress.show(progress);
    const second = Math.floor(positionMs / 1000);
    if (second !== this.shownSecond) {
      this.shownSecond = second;
      this.elapsed.textContent = formatTime(positionMs);
    }
  }

  setPlaying(playing: boolean): void {
    this.toggleButton.dataset.playing = String(playing);
    this.toggleButton.setAttribute("aria-label", t(playing ? "player.pause" : "player.play"));
    if (this.element.dataset.state === "idle") return;
    this.element.dataset.state = playing ? "playing" : "paused";
  }

  /** Nothing is playing: the card folds and fades away. */
  clear(): void {
    this.setOpen(false);
    this.element.dataset.state = "idle";
    this.durationMs = 0;
  }
}
