import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Config, LyricLine } from "./ipc";
import { DEFAULT_EDGE_LIGHT } from "./scene/edgeLightSettings";

const invoke = vi.fn();
URL.createObjectURL = vi.fn(() => "blob:cover");
const convertFileSrc = vi.fn((path: string) => `asset:${path}`);
const listeners = new Map<string, (event: { payload: unknown }) => void>();
const setTrack = vi.fn();
const clear = vi.fn();
const setCover = vi.fn().mockResolvedValue(undefined);
const setPlaying = vi.fn();
const setLines = vi.fn();
const jumpTo = vi.fn();
const tick = vi.fn();
const setAppearance = vi.fn();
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
const queueSet = vi.fn();
const queueClear = vi.fn();
const ambientSetTrack = vi.fn();
const ambientSetCover = vi.fn();
const ambientSetPosition = vi.fn();
const configureEdge = vi.fn();
const pauseEdge = vi.fn();
vi.mock("./scene/edgeGlow", () => ({
  EdgeGlow: class {
    configure = configureEdge;
    setPaused = pauseEdge;
    setEnabled = vi.fn();
    setPlaying = vi.fn();
    setColour = vi.fn();
    audio = vi.fn();
  },
}));
vi.mock("./scene/queuePanel", () => ({ QueuePanel: class { set = queueSet; clear = queueClear; } }));
vi.mock("./scene/ambient", async (importOriginal) => ({
  ...await importOriginal<typeof import("./scene/ambient")>(),
  AmbientBackground: class {
    setTrack = ambientSetTrack;
    setCoverUrl = ambientSetCover;
    setPosition = ambientSetPosition;
    setAppearance = vi.fn();
    setEnabled = vi.fn();
  },
}));
vi.mock("./scene/lyrics", () => ({
  LyricsView: class {
    setLines = setLines;
    jumpTo = jumpTo;
    tick = tick;
    pause = pause;
    resume = resume;
    setAppearance = setAppearance;
    refit = vi.fn();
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
    vi.spyOn(performance, "now").mockImplementation(() => now);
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

  it("hands the upcoming songs of a queue update to the panel", async () => {
    await import("./main");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("request_media_snapshot"));
    const next = [{ title: "Next", artists: ["Someone"] }];
    emit("queue-update", { now: { title: "Now", artists: [] }, next });
    expect(queueSet).toHaveBeenCalledWith(next);
    queueSet.mockClear();
    emit("pause");
    emit("resume");
    expect(queueSet).not.toHaveBeenCalled();
    expect(queueClear).not.toHaveBeenCalled();
  });

  it("discards a pending cover when playback goes idle", async () => {
    let finish!: (bytes: ArrayBuffer) => void;
    invoke.mockImplementation(async (name: string) => {
      if (name === "get_config") return { ...cfg, scene: "ambient" };
      if (name === "read_cover") return new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
    });
    await import("./main");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("request_media_snapshot"));
    emit("track-changed", track);
    expect(invoke).toHaveBeenCalledWith("read_cover", { path: track.coverPath });
    emit("idle");
    finish(new ArrayBuffer(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(setCover).toHaveBeenLastCalledWith(null);
    expect(ambientSetCover).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("sets the current paused progress when re-entering an existing ambient scene", async () => {
    await import("./main");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("request_media_snapshot"));
    emit("config-changed", { ...cfg, scene: "ambient" });
    emit("config-changed", cfg);
    emit("track-changed", { ...track, coverPath: null });
    emit("playback-state", { playing: false, positionMs: 2000, updatedAtMs: now });
    ambientSetTrack.mockClear();
    ambientSetPosition.mockClear();
    emit("config-changed", { ...cfg, scene: "ambient" });
    expect(ambientSetTrack).toHaveBeenCalledWith(expect.objectContaining({ title: track.title }), true);
    expect(ambientSetPosition).toHaveBeenCalledExactlyOnceWith(2000);
    expect(ambientSetTrack.mock.invocationCallOrder[0]).toBeLessThan(ambientSetPosition.mock.invocationCallOrder[0]);
  });

  it("applies queue count, visibility and covers to the current playback state", async () => {
    await import("./main");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("request_media_snapshot"));
    const next = [{ title: "Next", artists: [] }, { title: "Later", artists: [] }];
    emit("queue-update", { now: null, next });
    emit("config-changed", { ...cfg, queueCount: 1, queueCovers: false });
    expect(queueSet).toHaveBeenLastCalledWith(next.slice(0, 1));
    expect(document.querySelector("#vinyl")?.hasAttribute("data-queue-no-covers")).toBe(true);
    emit("config-changed", { ...cfg, queue: false });
    expect(queueSet).toHaveBeenLastCalledWith([]);
    emit("config-changed", cfg);
    expect(queueSet).toHaveBeenLastCalledWith(next);
    expect(document.querySelector("#vinyl")?.hasAttribute("data-queue-no-covers")).toBe(false);
  });

  it("overlays previews and restores the latest saved appearance when they end", async () => {
    await import("./main");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("request_media_snapshot"));
    const next = [{ title: "Next", artists: [] }, { title: "Later", artists: [] }];
    emit("queue-update", { now: null, next });
    emit("config-preview", { lyricAppearance: { scale: 1.4 }, queueCount: 1 });
    expect(setAppearance).toHaveBeenLastCalledWith(expect.objectContaining({ lyricAppearance: { scale: 1.4 } }), "instagram");
    expect(queueSet).toHaveBeenLastCalledWith(next.slice(0, 1));
    emit("config-changed", { ...cfg, lyricAppearance: { scale: 1.2, alignment: "right" } });
    expect(setAppearance).toHaveBeenLastCalledWith(expect.objectContaining({
      lyricAppearance: { scale: 1.4, alignment: "right" },
    }), "instagram");
    emit("config-preview", {});
    expect(setAppearance).toHaveBeenLastCalledWith(expect.objectContaining({
      lyricAppearance: { scale: 1.2, alignment: "right" },
    }), "instagram");
    expect(queueSet).toHaveBeenLastCalledWith(next);
  });

  it("previews Edge Light settings without reapplying the scene and forwards pause state", async () => {
    await import("./main");
    await vi.waitFor(() => expect(configureEdge).toHaveBeenCalledWith(DEFAULT_EDGE_LIGHT));
    emit("config-changed", { ...cfg, edgeLight: { speed: 0.6, width: 1.2 } });
    expect(configureEdge).toHaveBeenLastCalledWith({ ...DEFAULT_EDGE_LIGHT, speed: 0.6, width: 1.2 });
    setAppearance.mockClear();
    invoke.mockClear();
    emit("config-preview", { edgeLight: { width: 100, softness: NaN } });
    expect(configureEdge).toHaveBeenLastCalledWith({ ...DEFAULT_EDGE_LIGHT, speed: 0.6, width: 1.6 });
    expect(setAppearance).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    emit("config-preview", {});
    expect(configureEdge).toHaveBeenLastCalledWith({ ...DEFAULT_EDGE_LIGHT, speed: 0.6, width: 1.2 });
    emit("pause");
    emit("resume");
    expect(pauseEdge.mock.calls).toEqual([[true], [false]]);
  });

  it("loads config, places the now-playing box, and ignores an obsolete background lookup", async () => {
    await import("./main");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("request_media_snapshot"));
    expect(snapshotListeners).toEqual(
      ["audio-frame", "config-changed", "config-preview", "cover-changed", "idle", "lyrics", "pause", "playback-state", "queue-update", "resume", "track-changed"],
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
    pendingFrame?.(now);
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

    await vi.waitFor(() => expect(setCover).toHaveBeenCalledWith("blob:cover"));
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
