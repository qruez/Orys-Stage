import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Config, LyricLine } from "./ipc";

const invoke = vi.fn();
const convertFileSrc = vi.fn((path: string) => `asset:${path}`);
const listeners = new Map<string, (event: { payload: unknown }) => void>();
const setTrack = vi.fn();
const clear = vi.fn();
const setCover = vi.fn().mockResolvedValue(undefined);
const setPlaying = vi.fn();
const setLines = vi.fn();
const jumpTo = vi.fn();
const tick = vi.fn();
const pause = vi.fn();
const resume = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return vi.fn();
  },
}));
vi.mock("./scene/desktopPointer", () => ({ setupDesktopPointer: vi.fn() }));
vi.mock("./scene/nowPlaying", () => ({
  NowPlaying: class {
    element = document.createElement("figure");
    actions = null;
    setVolume = vi.fn();
    setTrack = setTrack;
    setCover = setCover;
    setPlaying = setPlaying;
    setPosition = vi.fn();
    clear = clear;
  },
}));
vi.mock("./scene/lyrics", () => ({
  LyricsView: class {
    setLines = setLines;
    jumpTo = jumpTo;
    tick = tick;
    pause = pause;
    resume = resume;
    setMotion = vi.fn();
    setTitle = vi.fn();
  },
}));
vi.mock("./scene/palette", () => ({
  FALLBACK_PALETTE: { accent: [1, 2, 3], deep: [4, 5, 6] },
  paletteFromImage: vi.fn().mockResolvedValue({ accent: [1, 2, 3], deep: [4, 5, 6] }),
  rgbCss: ([r, g, b]: number[]) => `rgb(${r} ${g} ${b})`,
}));
vi.mock("gsap", () => ({ gsap: { globalTimeline: { pause, resume } } }));

function emit(name: string, payload?: unknown): void {
  const handle = listeners.get(name);
  expect(handle).toBeDefined();
  handle?.({ payload });
}

describe("wallpaper entry", () => {
  const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
  const cfg: Config = { background: null, vinyl: rect, lyrics: rect, autostart: false };
  const lines: LyricLine[] = [{ start_ms: 0, end_ms: 1000, text: "line", words: [] }];
  const track = { title: "Title", artist: "Artist", album: "Album", durationMs: 5000, coverPath: "cover.jpg" };
  let pendingFrame: FrameRequestCallback | undefined;
  let nextFrame: number;
  let now: number;
  let snapshotListeners: string[];

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    listeners.clear();
    pendingFrame = undefined;
    nextFrame = 0;
    now = 1000;
    snapshotListeners = [];
    document.body.innerHTML = '<div id="background"></div><div id="vinyl"></div><div id="lyrics"></div><div id="clock"></div><div id="nickname"></div>';
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    invoke.mockImplementation(async (name: string) => {
      if (name === "get_config") return cfg;
      if (name === "background_dir") return "C:/backgrounds";
      if (name === "request_media_snapshot") snapshotListeners = [...listeners.keys()].sort();
    });
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", vi.fn((frame: FrameRequestCallback) => {
      pendingFrame = frame;
      return ++nextFrame;
    }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn(() => { pendingFrame = undefined; }));
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads config, places the now-playing box, and ignores an obsolete background lookup", async () => {
    await import("./main");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("request_media_snapshot"));
    expect(snapshotListeners).toEqual(
      ["audio-frame", "config-changed", "idle", "lyrics", "pause", "playback-state", "resume", "track-changed"],
    );
    const vinyl = document.querySelector<HTMLElement>("#vinyl")!;
    expect(vinyl.style.width).toBe("30%");

    emit("config-changed", { ...cfg, background: { kind: "image", file: "first.jpg" } });
    emit("config-changed", { ...cfg, vinyl: { ...rect, w: 0.4 } });
    await vi.waitFor(() => {
      expect(vinyl.style.width).toBe("40%");
      expect(document.querySelector("#background.is-empty")).not.toBeNull();
      expect(document.querySelector("#background img")).toBeNull();
    });

    emit("config-changed", { ...cfg, background: { kind: "image", file: "second.jpg" } });
    await vi.waitFor(() => {
      expect(document.querySelector("#background img")?.getAttribute("src"))
        .toBe("asset:C:/backgrounds/second.jpg");
    });
  });

  it("keeps one lyric frame pending and resyncs after seeking, pausing, and resuming", async () => {
    await import("./main");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("request_media_snapshot"));

    emit("track-changed", track);
    expect(setCover).toHaveBeenCalledWith("asset:cover.jpg");
    expect(setTrack).toHaveBeenCalledWith({ title: "Title", artist: "Artist", album: "Album", durationMs: 5000 });
    expect(setLines).toHaveBeenLastCalledWith(null);
    emit("playback-state", { playing: true, positionMs: 200, updatedAtMs: now });
    emit("playback-state", { playing: true, positionMs: 250, updatedAtMs: now });
    expect(setPlaying).toHaveBeenLastCalledWith(true);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    emit("lyrics", { trackKey: "track", lines });
    expect(setLines).toHaveBeenLastCalledWith(lines);
    expect(jumpTo).toHaveBeenLastCalledWith(250);

    now = 1200;
    pendingFrame?.(0);
    expect(tick).toHaveBeenLastCalledWith(450);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
    emit("playback-state", { playing: true, positionMs: 4000, updatedAtMs: now });
    expect(jumpTo).toHaveBeenLastCalledWith(4000);

    emit("pause");
    expect(pause).toHaveBeenCalledTimes(2);
    expect(pendingFrame).toBeUndefined();
    emit("playback-state", { playing: true, positionMs: 4010, updatedAtMs: now });
    expect(pendingFrame).toBeUndefined();
    now = 2400;
    emit("resume");
    expect(resume).toHaveBeenCalledTimes(2);
    expect(jumpTo).toHaveBeenLastCalledWith(5000);
    expect(pendingFrame).toBeDefined();

    emit("idle");
    expect(setCover).toHaveBeenLastCalledWith(null);
    expect(clear).toHaveBeenCalled();
    expect(setLines).toHaveBeenLastCalledWith(null);
    expect(pendingFrame).toBeUndefined();
    emit("pause");
    emit("resume");
    expect(pendingFrame).toBeUndefined();
  });
});
