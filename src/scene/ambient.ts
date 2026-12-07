import { gsap } from "gsap";
import type { AmbientAppearance, TrackChanged } from "../ipc";
import { AMBIENT_DEFAULTS, ambientVariables, applyVariables } from "./appearance";

export const AMBIENT_TIMING = {
  widgetIn: 0.7,
  hold: AMBIENT_DEFAULTS.hold,
  textFold: 0.6,
  cardToCover: 0.5,
  expand: 0.9,
  crossfade: 0.8,
} as const;

const SAMPLE_SIZE = 64;
const COVER_OVERSCAN = 1.15;

export type AmbientTrack = Pick<TrackChanged, "title" | "artist" | "durationMs"> & { coverUrl: string | null };

export class AmbientBackground {
  private readonly root: HTMLDivElement;
  private readonly light: HTMLDivElement;
  private readonly hero: HTMLElement;
  private readonly glass: HTMLDivElement;
  private readonly coverFrame: HTMLDivElement;
  private readonly cover: HTMLImageElement;
  private readonly coverShade: HTMLDivElement;
  private readonly copy: HTMLElement;
  private readonly title: HTMLParagraphElement;
  private readonly artist: HTMLParagraphElement;
  private readonly progress: HTMLSpanElement;
  private readonly motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private front: HTMLCanvasElement;
  private back: HTMLCanvasElement;
  private intro: gsap.core.Timeline | null = null;
  private fade: gsap.core.Tween | null = null;
  private coverUrl: string | null = null;
  private coverRequest = 0;
  // Undefined is still loading. Null is a track without usable cover art.
  private decoded: HTMLImageElement | null | undefined = null;
  private displayed: HTMLImageElement | null = null;
  private showingLight = true;
  private immediateLight = true;
  private durationMs = 0;
  private appearance: AmbientAppearance = AMBIENT_DEFAULTS;

  constructor(parent: HTMLElement) {
    const doc = parent.ownerDocument;
    const el = <T extends keyof HTMLElementTagNameMap>(tag: T, className: string, host?: HTMLElement) => {
      const node = doc.createElement(tag);
      node.className = className;
      host?.append(node);
      return node;
    };
    this.root = el("div", "ambient", parent);
    this.root.hidden = true;
    this.light = el("div", "ambient-light", this.root);
    this.light.setAttribute("aria-hidden", "true");
    this.back = el("canvas", "ambient-layer", this.light);
    this.front = el("canvas", "ambient-layer", this.light);
    for (const canvas of [this.back, this.front]) {
      canvas.width = canvas.height = SAMPLE_SIZE;
    }
    this.back.style.opacity = "0";
    this.front.style.opacity = "1";
    const scrim = el("div", "ambient-scrim", this.root);
    scrim.setAttribute("aria-hidden", "true");

    this.hero = el("figure", "ambient-hero", this.root);
    this.hero.hidden = true;
    this.glass = el("div", "ambient-glass", this.hero);
    this.coverFrame = el("div", "ambient-cover-frame", this.hero);
    this.cover = el("img", "ambient-cover", this.coverFrame);
    this.cover.alt = "";
    this.cover.decoding = "async";
    this.coverShade = el("div", "ambient-cover-shade", this.coverFrame);
    this.copy = el("figcaption", "ambient-copy", this.hero);
    this.title = el("p", "ambient-title", this.copy);
    this.artist = el("p", "ambient-artist", this.copy);
    this.title.dir = this.artist.dir = "auto";
    const bar = el("div", "ambient-progress", this.copy);
    bar.setAttribute("aria-hidden", "true");
    this.progress = el("span", "ambient-progress-fill", bar);
  }

  setAppearance(settings?: Partial<AmbientAppearance>): void {
    const next = { ...AMBIENT_DEFAULTS, ...settings };
    const holdChanged = next.hold !== this.appearance.hold;
    this.appearance = next;
    applyVariables(this.root, ambientVariables(next));
    const intro = this.intro;
    if (!intro) return;
    if (!next.intro) {
      this.stopIntro();
      this.showLight();
      return;
    }
    const { hold, fold, light } = intro.labels;
    const transition = fold ?? light;
    const playhead = intro.time();
    if (holdChanged && hold !== undefined && transition !== undefined && playhead < transition) {
      const start = Math.max(hold + next.hold, playhead);
      intro.shiftChildren(start - transition, true, transition);
      intro.labels.hold = hold;
    }
  }

  setEnabled(on: boolean): void {
    if (on === !this.root.hidden) return;
    this.root.hidden = !on;
    if (on) {
      if (this.decoded === undefined) this.loadCover();
      this.motion.addEventListener("change", this.onMotionChange);
      this.showLight();
    } else {
      this.coverRequest++;
      this.motion.removeEventListener("change", this.onMotionChange);
      this.stopIntro();
      this.fade?.progress(1);
      this.immediateLight = true;
    }
  }

  setTrack(track: AmbientTrack | null, playIntro = false): void {
    const coverUrl = track?.coverUrl ?? null;
    const coverChanged = coverUrl !== this.coverUrl;
    if (coverChanged) {
      this.coverUrl = coverUrl;
      this.decoded = undefined;
    }
    if (this.root.hidden) return;

    this.stopIntro();
    if (track && playIntro && this.appearance.intro) this.playIntro(track);
    if (coverChanged) this.loadCover();
    else if (this.showingLight) this.showLight();
  }

  /** The picture of the current track turned up late: swap it in without restarting the intro. */
  setCoverUrl(coverUrl: string | null): void {
    if (coverUrl === this.coverUrl) return;
    this.coverUrl = coverUrl;
    this.decoded = undefined;
    if (!this.root.hidden) this.loadCover();
  }

  private loadCover(): void {
    const request = ++this.coverRequest;
    const finish = (image: HTMLImageElement | null) => {
      if (request !== this.coverRequest) return;
      this.decoded = image;
      if (this.showingLight) {
        this.showLight();
      } else if (image && this.intro && this.intro.time() < (this.intro.labels.expand ?? Infinity)) {
        // Once the cover is expanding, late art belongs to the light crossfade.
        this.cover.src = image.src;
      }
    };
    if (!this.coverUrl) {
      finish(null);
      return;
    }
    const image = new Image();
    image.src = this.coverUrl;
    void image.decode().then(() => finish(image), () => finish(null));
  }

  private playIntro(info: AmbientTrack): void {
    this.durationMs = info.durationMs;
    this.showingLight = false;
    this.immediateLight = false;
    this.title.textContent = info.title;
    this.artist.textContent = info.artist;
    if (this.decoded) this.cover.src = this.decoded.src;
    else this.cover.removeAttribute("src");
    this.hero.hidden = false;
    this.setPosition(0);
    const reduced = this.motion.matches;
    gsap.set(this.hero, { opacity: 0, y: reduced ? 0 : 14 });
    gsap.set(this.coverFrame, { opacity: 1, scale: 1, y: 0 });
    gsap.set(this.glass, { opacity: 1, scale: 1 });
    gsap.set(this.copy, { opacity: 1, scaleY: 1 });
    gsap.set(this.coverShade, { opacity: 0 });

    const timing = AMBIENT_TIMING;
    const timeline = gsap.timeline({
      defaults: { ease: "power2.out" },
      onComplete: this.hideHero,
    });
    timeline
      .addLabel("widget")
      .to(this.hero, { opacity: 1, ...(reduced ? {} : { y: 0 }), duration: timing.widgetIn }, "widget")
      .addLabel("hold");
    if (!reduced) {
      const coverWidth = () => this.coverFrame.offsetWidth || 1;
      timeline
        .addLabel("fold", `hold+=${this.appearance.hold}`)
        .to(this.copy, { opacity: 0, scaleY: 0.08, duration: timing.textFold }, "fold")
        .addLabel("close")
        .to(this.glass, {
          opacity: 0,
          scaleX: () => coverWidth() / (this.hero.offsetWidth || 1),
          scaleY: () => coverWidth() / (this.hero.offsetHeight || 1),
          duration: timing.cardToCover,
        }, "close")
        .to(this.coverFrame, { y: () => this.copy.offsetHeight / 2, duration: timing.cardToCover }, "close")
        .addLabel("expand")
        .to(this.coverFrame, {
          scale: () => Math.max(this.root.clientWidth, this.root.clientHeight, coverWidth()) * COVER_OVERSCAN / coverWidth(),
          duration: timing.expand,
          ease: "expo.out",
        }, "expand")
        .to(this.coverShade, { opacity: 1, duration: timing.expand }, "expand");
    }
    timeline
      .addLabel("light", reduced ? `hold+=${this.appearance.hold}` : undefined)
      .call(() => {
        this.showingLight = true;
        this.showLight();
      }, [], "light")
      .to(reduced ? this.hero : this.coverFrame, { opacity: 0, duration: timing.crossfade }, "light");
    this.intro = timeline;
  }

  setPosition(positionMs: number): void {
    if (this.hero.hidden) return;
    const ratio = this.durationMs > 0 ? Math.max(0, Math.min(1, positionMs / this.durationMs)) : 0;
    this.progress.style.scale = `${ratio} 1`;
  }

  private stopIntro(): void {
    this.intro?.kill();
    this.hideHero();
    this.showingLight = true;
  }

  private readonly hideHero = () => {
    this.hero.hidden = true;
    this.intro = null;
  };

  private readonly onMotionChange = () => {
    if (!this.motion.matches || !this.intro) return;
    // Freeze the current pose and fade it out when reduced motion is turned on.
    this.intro.kill();
    this.showingLight = true;
    this.showLight();
    this.intro = gsap.timeline({ onComplete: this.hideHero })
      .to(this.hero, { opacity: 0, duration: AMBIENT_TIMING.crossfade });
  };

  private showLight(): void {
    const image = this.decoded;
    if (image === undefined || image === this.displayed) return;
    this.fade?.progress(1);
    const outgoing = this.front;
    const incoming = this.back;
    const ctx = incoming.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      if (image) {
        const { naturalWidth: w, naturalHeight: h } = image;
        const side = Math.min(w, h);
        ctx.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      }
    }
    this.displayed = image;
    this.front = incoming;
    this.back = outgoing;
    this.light.append(incoming);
    if (this.immediateLight) {
      incoming.style.opacity = "1";
      outgoing.style.opacity = "0";
      this.immediateLight = false;
    } else {
      // The new layer fades over an opaque one, keeping their combined light steady.
      this.fade = gsap.to(incoming, {
        opacity: 1,
        duration: AMBIENT_TIMING.crossfade,
        ease: "power2.inOut",
        onComplete: () => {
          outgoing.style.opacity = "0";
          this.fade = null;
        },
      });
    }
  }
}
