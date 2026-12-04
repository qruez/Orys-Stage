import { gsap } from "gsap";
import type { AudioFeatures } from "./camera";
import { DropDetector } from "./drop";

/** Pre-rendered effect clips for a scene (rendered on black, composited with `screen`). */
export interface VfxDef {
  /** Looping light rays and haze, behind the figure. */
  rays?: string;
  /** One shockwave burst, behind the figure, fired by hard kicks. */
  shock?: string;
  /** Where the burst should centre, as a shift of the clip in viewport fractions (x, y). */
  shockOffset?: [number, number];
  /** Looping sparks in front of everything. */
  embers?: string;
  /** Full-frame surge played when the drop lands (build, then settle back). */
  surge?: string;
  /**
   * Fit the surge clip onto the wallpaper when the generator re-framed the shot:
   * shift (viewport fractions) and scale; `screen` lays it over the scene as light only.
   */
  surgeFit?: { x: number; y: number; scale: number; screen?: boolean };
}

/**
 * Minimum gap between two shockwaves, so a fast kick pattern never strobes. A burst also
 * never restarts while it is still playing: rewinding cut it off halfway and stalled the decoder.
 */
const SHOCK_COOLDOWN_S = 1.6;
const SHOCK_KICK = 0.82;

function clip(src: string, className: string, loop: boolean): HTMLVideoElement {
  const video = document.createElement("video");
  video.className = `vfx ${className}`;
  video.src = src;
  video.muted = true;
  video.loop = loop;
  video.playsInline = true;
  video.preload = "auto";
  video.disablePictureInPicture = true;
  return video;
}

/**
 * The effect clips of a depth scene. Rays and shockwaves sit between the back and the front
 * canvas (so the figure stays in front of them); sparks sit over everything; the drop surge
 * takes over the whole frame for a few seconds.
 */
export class VfxLayers {
  readonly back: HTMLVideoElement[] = [];
  private readonly rays?: HTMLVideoElement;
  private readonly shock?: HTMLVideoElement;
  private readonly embers?: HTMLVideoElement;
  private readonly surge?: HTMLVideoElement;
  private readonly drops = new DropDetector();
  private lastShock = -Infinity;
  private paused = false;

  constructor(def: VfxDef, sceneRoot: HTMLElement, front: Element, embersRoot: HTMLElement) {
    if (def.rays) this.rays = clip(def.rays, "vfx-rays", true);
    if (def.shock) {
      this.shock = clip(def.shock, "vfx-shock", false);
      if (def.shockOffset) this.shock.style.translate = `${def.shockOffset[0] * 100}vw ${def.shockOffset[1] * 100}vh`;
    }
    if (def.embers) this.embers = clip(def.embers, "vfx-embers", true);
    if (def.surge) {
      this.surge = clip(def.surge, "vfx-surge", false);
      const fit = def.surgeFit;
      if (fit) {
        this.surge.style.translate = `${fit.x * 100}vw ${fit.y * 100}vh`;
        this.surge.style.scale = String(fit.scale);
        if (fit.screen) this.surge.style.mixBlendMode = "screen";
      }
    }
    for (const video of [this.rays, this.shock]) {
      if (video) {
        sceneRoot.insertBefore(video, front);
        this.back.push(video);
      }
    }
    if (this.surge) sceneRoot.append(this.surge);
    if (this.embers) embersRoot.append(this.embers);
    for (const video of [this.rays, this.embers]) void video?.play().catch(() => {});
    this.surge?.addEventListener("ended", () => this.surge?.classList.remove("is-on"));
  }

  /** One audio frame; `kick` is the current kick envelope, `now` seconds. */
  audio(f: AudioFeatures, kick: number, now: number): void {
    if (this.paused) return;
    if (this.rays) this.rays.style.opacity = (0.35 + 0.65 * Math.min(1, f.bass * 0.6 + kick * 0.6)).toFixed(3);
    const shockIdle = this.shock !== undefined && (this.shock.paused || this.shock.ended);
    if (this.shock && shockIdle && f.beat && f.beatStrength >= SHOCK_KICK && now - this.lastShock >= SHOCK_COOLDOWN_S) {
      this.lastShock = now;
      this.fire(this.shock);
    }
    if (this.surge && this.drops.push(f, now)) {
      this.surge.classList.add("is-on");
      this.fire(this.surge);
    }
  }

  private fire(video: HTMLVideoElement): void {
    video.currentTime = 0;
    void video.play().catch(() => {});
    if (video === this.shock) {
      gsap.fromTo(video, { opacity: 1 }, { opacity: 0, duration: video.duration || 3, ease: "power2.in", overwrite: true });
    }
  }

  pause(): void {
    this.paused = true;
    for (const video of this.all()) video.pause();
  }

  resume(): void {
    this.paused = false;
    for (const video of [this.rays, this.embers]) void video?.play().catch(() => {});
    if (this.surge?.classList.contains("is-on")) void this.surge.play().catch(() => {});
  }

  dispose(): void {
    for (const video of this.all()) {
      gsap.killTweensOf(video);
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
    }
  }

  private all(): HTMLVideoElement[] {
    return [this.rays, this.shock, this.embers, this.surge].filter((v): v is HTMLVideoElement => v !== undefined);
  }
}
