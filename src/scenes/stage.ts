import { gsap } from "gsap";
import type { LyricsView } from "../scene/lyrics";
import type { Palette, Rgb } from "../scene/palette";
import { cameraPose, kickEnvelope, type AudioFeatures } from "./camera";
import { DepthScene } from "./depth";
import { LiveDirector } from "./live/director";
import { LiveScene } from "./live/liveScene";
import type { LivePose } from "./live/types";
import type { SceneDef } from "./scenes";
import { VfxLayers } from "./vfx";
import { SectionTracker } from "../scene/section";

/** How strongly each layer follows the camera: the figure moves more than the wall behind it. */
const DEPTH = { back: 0.55, vfx: 0.75, front: 1, lyricsBehind: 0.75, lyricsFront: 1.15 } as const;
const EMBER_COUNT = 26;

type Mover = { zoom: (value: number) => void; rotY: gsap.QuickToFunc; rotX: gsap.QuickToFunc; x: gsap.QuickToFunc; y: gsap.QuickToFunc };

function mover(target: Element): Mover {
  gsap.set(target, { transformPerspective: 1400 });
  const q = (prop: string, duration = 0.28) => gsap.quickTo(target, prop, { duration, ease: "power3.out" });
  // Zoom follows fast so a kick lands as a punch, not a drift. quickTo cannot drive the
  // "scale" shorthand (it rebuilt the tween and warned on every call), so drive both axes.
  const zoomX = q("scaleX", 0.09);
  const zoomY = q("scaleY", 0.09);
  const zoom = (value: number) => {
    zoomX(value);
    zoomY(value);
  };
  return { zoom, rotY: q("rotationY"), rotX: q("rotationX"), x: q("xPercent"), y: q("yPercent") };
}

/**
 * Owns the active scene: depth layers, music camera, sparks, palette and edit-style lyrics.
 * With no scene everything returns to the plain wallpaper.
 */
export class SceneStage {
  private scene: SceneDef | null = null;
  private depth: DepthScene | null = null;
  private vfx: VfxLayers | null = null;
  private live: LiveScene | null = null;
  private director: LiveDirector | null = null;
  /** The current song's stage colour (null: grey cover or nothing playing). */
  private songColour: Rgb | null = null;
  private movers: { el: Element; weight: number; m: Mover }[] = [];
  private readonly started = performance.now();
  /** Calm / normal / hook, from the audio; each song starts fresh. */
  private sections = new SectionTracker();
  /** Last kick (seconds since start) and its strength; lyric hits count as kicks too. */
  private kickAt: number | null = null;
  private kickStrength = 0;
  private reducedMotion = matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  /** Kick envelope (0..1) each audio frame, for widgets that pulse with the scene. */
  onKick: ((kick: number) => void) | null = null;

  constructor(
    private readonly els: {
      root: HTMLElement;
      vinyl: HTMLElement;
      lyrics: HTMLElement;
      embers: HTMLElement;
      atmosphere: HTMLElement;
      /** Widgets that stay still while the camera shakes (the stage only clears them). */
      nickname?: HTMLElement;
      clock?: HTMLElement;
    },
    private readonly lyrics: LyricsView,
    private readonly applyPalette: (palette: Palette) => void,
  ) {
    lyrics.onImpact = (strength) => this.impact(strength);
  }

  get active(): SceneDef | null {
    return this.scene;
  }

  set(scene: SceneDef | null): void {
    if (scene?.id === this.scene?.id) return;
    this.depth?.dispose();
    this.depth = null;
    this.vfx?.dispose();
    this.vfx = null;
    this.live?.dispose();
    this.live = null;
    this.director = null;
    this.movers = [];
    gsap.set(this.widgetEls(), { clearProps: "transform" });
    this.onKick?.(0);
    this.els.embers.replaceChildren();
    this.els.atmosphere.style.removeProperty("--bass");
    this.els.atmosphere.style.removeProperty("--kick");
    this.kickAt = null;
    this.scene = scene;
    document.body.toggleAttribute("data-scene", scene !== null);
    this.lyrics.setEditMode(scene?.editLyrics ?? false);
    if (!scene) return;
    if (scene.live) {
      this.setLive(scene);
      return;
    }

    try {
      this.depth = new DepthScene(this.els.root, scene);
    } catch (error) {
      console.error("Depth scene unavailable; showing the plain wallpaper", error);
      this.scene = null;
      document.body.removeAttribute("data-scene");
      return;
    }
    this.applyPalette(scene.palette);
    if (scene.vfx) {
      // Reduced motion keeps the calm loops and drops the bursts.
      const vfx = this.reducedMotion ? { rays: scene.vfx.rays, embers: scene.vfx.embers } : scene.vfx;
      this.vfx = new VfxLayers(vfx, this.els.root, this.depth.front.element, this.els.embers);
    }
    if (scene.embers && !scene.vfx?.embers) this.spawnEmbers();
    if (this.reducedMotion) return;
    this.movers = [
      { el: this.depth.back.element, weight: DEPTH.back, m: mover(this.depth.back.element) },
      ...(this.vfx?.back ?? []).map((el) => ({ el, weight: DEPTH.vfx, m: mover(el) })),
      { el: this.depth.front.element, weight: DEPTH.front, m: mover(this.depth.front.element) },
      ...this.widgetMovers(),
    ];
  }

  /** Every box the stage may have moved: cleared when the scene changes. */
  private widgetEls(): HTMLElement[] {
    const { vinyl, lyrics, nickname, clock } = this.els;
    return [vinyl, lyrics, nickname, clock].filter((el): el is HTMLElement => el !== undefined);
  }

  /** Only the lyrics ride the camera shake; the card, clock and nickname stay put. */
  private widgetMovers(): { el: Element; weight: number; m: Mover }[] {
    const { lyrics } = this.els;
    return [{ el: lyrics, weight: DEPTH.lyricsFront, m: mover(lyrics) }];
  }

  private setLive(scene: SceneDef): void {
    try {
      this.live = new LiveScene(this.els.root, scene.live!);
    } catch (error) {
      console.error("Live scene unavailable; showing the plain wallpaper", error);
      this.scene = null;
      document.body.removeAttribute("data-scene");
      return;
    }
    this.live.setColour(this.songColour, 0);
    this.director = new LiveDirector({ reducedMotion: this.reducedMotion });
    this.applyPalette(scene.palette);
    if (this.reducedMotion) return;
    // The three.js camera moves the scene itself; the DOM boxes only follow it a little.
    this.movers = this.widgetMovers();
  }

  /** Stage colour from the album cover; the live scene crossfades to it. */
  setSongColour(rgb: Rgb | null): void {
    this.songColour = rgb;
    this.live?.setColour(rgb);
  }

  /** A new track started: the live scene rolls haze through. */
  trackChanged(): void {
    this.sections = new SectionTracker();
    this.lyrics.setSection?.("normal");
    if (!this.live || !this.director) return;
    for (const kind of this.director.trackChanged(this.now())) this.live.fire(kind);
  }

  /** One `audio-frame` from Rust (~30 Hz). */
  audio(features: AudioFeatures): void {
    if (!this.scene) return;
    if (this.live && this.director) {
      this.audioLive(features, this.live, this.director);
      return;
    }
    this.lyrics.setIntensity(Math.max(features.bass, features.beatStrength));
    if (features.beat) this.lyrics.noteBeat?.(features.beatStrength);
    this.lyrics.setSection?.(this.sections.update(features, performance.now() / 1000));
    this.els.embers.style.setProperty("--energy", features.energy.toFixed(3));
    if (features.beat) this.els.embers.style.setProperty("--kick", features.beatStrength.toFixed(3));
    const now = this.now();
    if (features.beat) this.kick(features.beatStrength, now);
    const kick = kickEnvelope(this.kickAt, this.kickStrength, now);
    this.els.atmosphere.style.setProperty("--bass", (features.bass ** 1.5).toFixed(3));
    this.els.atmosphere.style.setProperty("--kick", kick.toFixed(3));
    this.vfx?.audio(features, kick, now);
    this.onKick?.(this.reducedMotion ? 0 : kick);
    const pose = cameraPose(features, now, this.reducedMotion ? 0 : kick);
    const lyricsBehind = this.els.lyrics.dataset.depth === "behind";
    for (const { el, weight, m } of this.movers) {
      const w = el === this.els.lyrics && lyricsBehind ? DEPTH.lyricsBehind : weight;
      m.zoom(1 + (pose.zoom - 1) * w);
      m.rotY(pose.rotY * w);
      m.rotX(pose.rotX * w);
      m.x(pose.shakeX * 100 * w);
      m.y(pose.shakeY * 100 * w);
    }
  }

  private audioLive(features: AudioFeatures, live: LiveScene, director: LiveDirector): void {
    this.lyrics.setIntensity(Math.max(features.bass, features.beatStrength));
    if (features.beat) this.lyrics.noteBeat?.(features.beatStrength);
    this.lyrics.setSection?.(this.sections.update(features, performance.now() / 1000));
    const now = this.now();
    if (features.beat) this.kick(features.beatStrength, now);
    this.onKick?.(this.reducedMotion ? 0 : kickEnvelope(this.kickAt, this.kickStrength, now));
    const { pose, events } = director.update(features, now);
    live.setPose(pose);
    live.setEnergy(features.energy);
    // A scene only gets the effects it has clips for.
    for (const kind of events) if (this.scene?.live?.bursts[kind]) live.fire(kind);
    this.followCamera(pose);
  }

  /** DOM boxes drift a little against the camera so they sit inside the 3D space. */
  private followCamera(pose: LivePose): void {
    const lyricsBehind = this.els.lyrics.dataset.depth === "behind";
    for (const { el, weight, m } of this.movers) {
      const w = el === this.els.lyrics && lyricsBehind ? DEPTH.lyricsBehind : weight;
      m.zoom(1 + 0.05 * pose.dolly * w);
      m.rotY(pose.yawDeg * 0.2 * w);
      m.rotX(-pose.pitchDeg * 0.2 * w);
      m.x(-pose.yawDeg * 0.25 * w);
      m.y(0);
    }
  }

  private now(): number {
    return (performance.now() - this.started) / 1000;
  }

  /** A new kick replaces a weaker one still ringing, never a stronger one. */
  private kick(strength: number, now: number): void {
    if (kickEnvelope(this.kickAt, this.kickStrength, now) > strength) return;
    this.kickAt = now;
    this.kickStrength = strength;
  }

  /** A slam/zoom word landed: a hard downward jolt of the whole scene plus a kick of pressure. */
  private impact(strength: number): void {
    if (!this.scene || this.reducedMotion) return;
    this.kick(Math.min(1, 0.5 + strength * 0.5), this.now());
    const targets = this.movers.map((mover) => mover.el);
    gsap.fromTo(targets, { y: 0 }, { y: 6 + 14 * strength, duration: 0.045, yoyo: true, repeat: 1, ease: "power3.out" });
  }

  private spawnEmbers(): void {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < EMBER_COUNT; i++) {
      const ember = document.createElement("span");
      ember.className = "ember";
      ember.style.setProperty("--x", `${gsap.utils.random(2, 98)}vw`);
      ember.style.setProperty("--drift", `${gsap.utils.random(-8, 8)}vw`);
      ember.style.setProperty("--size", `${gsap.utils.random(2, 5)}px`);
      ember.style.setProperty("--dur", `${gsap.utils.random(7, 15)}s`);
      ember.style.setProperty("--delay", `${-gsap.utils.random(0, 15)}s`);
      frag.append(ember);
    }
    this.els.embers.append(frag);
  }

  pause(): void {
    this.live?.pause();
    this.depth?.pause();
    this.vfx?.pause();
  }

  resume(): void {
    this.live?.resume();
    this.depth?.resume();
    this.vfx?.resume();
  }
}
