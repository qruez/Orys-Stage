// @vitest-environment jsdom
import { gsap } from "gsap";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AMBIENT_TIMING, AmbientBackground } from "./ambient";

const track = { title: "Yin Yang", artist: "Motive", durationMs: 200_000, coverUrl: null };
const drawImage = vi.fn();
const decode = vi.fn<() => Promise<void>>();
const motion = Object.assign(new EventTarget(), { matches: false });

describe("AmbientBackground", () => {
  let ambient: AmbientBackground;
  const root = () => document.querySelector<HTMLElement>(".ambient")!;
  const hero = () => root().querySelector<HTMLElement>(".ambient-hero")!;
  const layers = () => [...root().querySelectorAll("canvas")];
  const intro = () => gsap.globalTimeline.getChildren(false, false, true)
    .findLast((animation): animation is gsap.core.Timeline => "labels" in animation)!;

  beforeEach(() => {
    gsap.globalTimeline.pause();
    vi.stubGlobal("matchMedia", () => motion);
    motion.matches = false;
    drawImage.mockClear();
    decode.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal("Image", class {
      src = "";
      naturalWidth = 128;
      naturalHeight = 96;
      decode = decode;
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage, clearRect: vi.fn() } as unknown as CanvasRenderingContext2D);
    ambient = new AmbientBackground(document.body);
  });

  afterEach(() => {
    ambient.setEnabled(false);
    gsap.globalTimeline.clear().resume();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("holds the centered widget, folds the text, closes on the cover, expands, then crossfades", () => {
    expect(root().hidden).toBe(true);
    ambient.setEnabled(true);
    ambient.setTrack(track, true);
    expect(hero().hidden).toBe(false);
    expect(hero().textContent).toContain(track.title);
    expect(hero().textContent).toContain(track.artist);
    expect(AMBIENT_TIMING).toEqual({
      widgetIn: 0.7, hold: 3, textFold: 0.6, cardToCover: 0.5, expand: 0.9, crossfade: 0.8,
    });
    const timeline = intro();
    expect(Object.keys(timeline.labels)).toEqual(["widget", "hold", "fold", "close", "expand", "light"]);
    expect(Object.values(timeline.labels)).toEqual(
      [0, 0.7, 3.7, 4.3, 4.8, 5.7].map((time) => expect.closeTo(time)),
    );
    expect(timeline.duration()).toBeCloseTo(6.5);
    timeline.progress(1);
    expect(hero().hidden).toBe(true);
  });

  it("shows the current cover immediately on startup or when entering the mode mid-track", async () => {
    ambient.setTrack({ ...track, coverUrl: "/cover.webp" });
    expect(decode).not.toHaveBeenCalled();
    ambient.setEnabled(true);
    await vi.waitFor(() => expect(drawImage).toHaveBeenCalledTimes(1));
    expect(hero().hidden).toBe(true);
    expect(layers()).toHaveLength(2);
    expect(layers().every((layer) => layer.width === 64 && layer.height === 64)).toBe(true);
    expect(layers().map((layer) => layer.style.opacity)).toEqual(["0", "1"]);
    expect(drawImage.mock.calls[0].slice(1)).toEqual([16, 0, 96, 96, 0, 0, 64, 64]);
    expect(intro()).toBeUndefined();
  });

  it("reuses the two layers and fades the new cover over the previous cover", async () => {
    ambient.setTrack({ ...track, coverUrl: "/first.webp" });
    ambient.setEnabled(true);
    await vi.waitFor(() => expect(drawImage).toHaveBeenCalledTimes(1));
    const previous = layers()[1];

    ambient.setTrack({ ...track, coverUrl: "/second.webp" }, true);
    await vi.waitFor(() => expect(hero().querySelector("img")?.getAttribute("src")).toBe("/second.webp"));
    expect(drawImage).toHaveBeenCalledTimes(1);
    const timeline = intro();
    timeline.time(timeline.labels.light);
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(layers()).toHaveLength(2);
    expect(layers()[0]).toBe(previous);
    expect(previous.style.opacity).toBe("1");

    const fade = gsap.globalTimeline.getTweensOf(layers()[1])[0];
    expect(fade.duration()).toBe(AMBIENT_TIMING.crossfade);
    fade.progress(1);
    expect(layers().map((layer) => layer.style.opacity)).toEqual(["0", "1"]);
    timeline.progress(1);
    expect(drawImage).toHaveBeenCalledTimes(2);
  });

  it("uses only the fade phases with reduced motion and clamps playback progress", () => {
    motion.matches = true;
    ambient.setEnabled(true);
    ambient.setTrack(track, true);
    const timeline = intro();
    expect(Object.keys(timeline.labels)).toEqual(["widget", "hold", "light"]);
    expect(timeline.labels.light).toBeCloseTo(3.7);
    expect(timeline.duration()).toBeCloseTo(4.5);
    for (const tween of timeline.getChildren(false, true, false)) {
      expect(tween.vars).not.toHaveProperty("y");
      expect(tween.vars).not.toHaveProperty("scale");
    }

    const fill = root().querySelector<HTMLElement>(".ambient-progress-fill")!;
    ambient.setPosition(100_000);
    expect(fill.style.scale).toBe("0.5 1");
    ambient.setPosition(250_000);
    expect(fill.style.scale).toBe("1");
    ambient.setTrack({ ...track, durationMs: 0 }, true);
    ambient.setPosition(200);
    expect(fill.style.scale).toBe("0 1");
  });

  it("discards late art and cancels the previous intro on a track change or scene switch", async () => {
    let finishFirst!: () => void;
    decode.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }));
    ambient.setEnabled(true);
    ambient.setTrack({ ...track, coverUrl: "/first.webp" }, true);
    const firstIntro = intro();
    ambient.setTrack({ ...track, title: "Next", coverUrl: "/second.webp" }, true);
    const nextIntro = intro();
    finishFirst();
    await vi.waitFor(() => expect(hero().querySelector("img")?.getAttribute("src")).toBe("/second.webp"));
    nextIntro.progress(1);
    await vi.waitFor(() => expect(drawImage).toHaveBeenCalledTimes(1));
    expect(drawImage.mock.calls[0][0].src).toBe("/second.webp");
    expect(gsap.globalTimeline.getChildren()).not.toContain(firstIntro);
    ambient.setTrack(track, true);
    const currentIntro = intro();
    ambient.setEnabled(false);
    expect(root().hidden).toBe(true);
    expect(gsap.globalTimeline.getChildren()).not.toContain(currentIntro);
  });

  it("keeps late art out of the expanding cover and fades it into the light", async () => {
    let finish!: () => void;
    decode.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    ambient.setEnabled(true);
    ambient.setTrack({ ...track, coverUrl: "/late.webp" }, true);
    const timeline = intro();
    timeline.time(timeline.labels.expand + 0.1);
    finish();
    await Promise.resolve();
    expect(hero().querySelector("img")?.hasAttribute("src")).toBe(false);
    expect(drawImage).not.toHaveBeenCalled();
    timeline.progress(1);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(gsap.globalTimeline.getTweensOf(layers()[1])[0]?.duration()).toBe(AMBIENT_TIMING.crossfade);
  });

  it("switches a running intro to a fade when reduced motion is enabled", () => {
    ambient.setEnabled(true);
    ambient.setTrack(track, true);
    const timeline = intro();
    timeline.time(timeline.labels.expand + 0.1);
    const cover = hero().querySelector<HTMLElement>(".ambient-cover-frame")!;
    const pose = cover.style.transform;
    motion.matches = true;
    motion.dispatchEvent(new Event("change"));
    expect(gsap.globalTimeline.getChildren()).not.toContain(timeline);
    intro().progress(1);
    expect(cover.style.transform).toBe(pose);
    expect(hero().hidden).toBe(true);
  });

  it("updates the running hold and can switch off the intro immediately", () => {
    ambient.setEnabled(true);
    ambient.setTrack(track, true);
    const timeline = intro().time(1);
    ambient.setAppearance({ blur: 62, scrim: 0.72, hold: 5 });
    expect(root().style.getPropertyValue("--ambient-blur")).toBe("62px");
    expect(root().style.getPropertyValue("--ambient-scrim")).toBe("0.72");
    expect(timeline.time()).toBeCloseTo(1);
    expect(timeline.labels.hold).toBeCloseTo(0.7);
    expect(timeline.labels.fold).toBeCloseTo(5.7);
    expect(timeline.duration()).toBeCloseTo(8.5);

    ambient.setAppearance({ intro: false });
    expect(hero().hidden).toBe(true);
    expect(intro()).toBeUndefined();
    ambient.setTrack(track, true);
    expect(hero().hidden).toBe(true);
  });

  it.each([false, true])("does not shift the intro behind the playhead with reduced motion=%s", (reduced) => {
    motion.matches = reduced;
    ambient.setEnabled(true);
    ambient.setTrack(track, true);
    const timeline = intro().time(3);
    const label = reduced ? "light" : "fold";
    ambient.setAppearance({ hold: 0 });
    expect(timeline.labels[label]).toBeCloseTo(3);
    expect(timeline.labels.hold).toBeCloseTo(0.7);
    expect(hero().hidden).toBe(false);
    expect(timeline.duration()).toBeGreaterThan(3);
  });
});
