import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BurstPool } from "./bursts";

const urls = { explosion: "/explosion.mp4", shock: "/shock.mp4", sparks: "/sparks.mp4" };

describe("BurstPool", () => {
  let active: Set<HTMLMediaElement>;
  let ended: Set<HTMLMediaElement>;

  beforeEach(() => {
    active = new Set();
    ended = new Set();
    const media = HTMLMediaElement.prototype;
    vi.spyOn(media, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
      return !active.has(this);
    });
    vi.spyOn(media, "ended", "get").mockImplementation(function (this: HTMLMediaElement) {
      return ended.has(this);
    });
    vi.spyOn(media, "play").mockImplementation(function (this: HTMLMediaElement) {
      ended.delete(this);
      active.add(this);
      return Promise.resolve();
    });
    vi.spyOn(media, "pause").mockImplementation(function (this: HTMLMediaElement) {
      active.delete(this);
    });
    vi.spyOn(media, "load").mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  it("plays the requested clip on a detached, muted inline video", () => {
    const pool = new BurstPool(urls);
    const video = pool.fire("shock")!;

    expect(video.getAttribute("src")).toBe(urls.shock);
    expect(video.parentNode).toBeNull();
    expect(video.muted).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.preload).toBe("auto");
    expect(pool.playing()).toEqual([{ kind: "shock", video }]);
  });

  it("drops a third burst without seeking either busy player", () => {
    const pool = new BurstPool(urls);
    const explosion = pool.fire("explosion")!;
    const shock = pool.fire("shock")!;
    const seek = vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set");

    expect(explosion).not.toBe(shock);
    expect(pool.fire("sparks")).toBeNull();
    expect(seek).not.toHaveBeenCalled();
    expect(pool.playing()).toEqual([
      { kind: "explosion", video: explosion },
      { kind: "shock", video: shock },
    ]);
  });

  it("reuses and rewinds an ended player for another play of the same clip", () => {
    const pool = new BurstPool(urls, 1);
    const video = pool.fire("explosion")!;
    video.currentTime = 2;
    ended.add(video);

    expect(pool.playing()).toEqual([]);
    expect(pool.fire("explosion")).toBe(video);
    expect(video.currentTime).toBe(0);
    expect(pool.playing()).toEqual([{ kind: "explosion", video }]);
  });

  it("blocks new bursts while paused and resumes only the mid-clip player", () => {
    const pool = new BurstPool(urls);
    const playing = pool.fire("explosion")!;
    const finished = pool.fire("shock")!;
    playing.currentTime = 1.5;
    ended.add(finished);
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    play.mockClear();

    pool.pause();
    pool.pause();

    expect(playing.paused).toBe(true);
    expect(pool.playing()).toEqual([]);
    expect(pool.fire("sparks")).toBeNull();

    pool.resume();
    pool.resume();

    expect(play.mock.contexts).toHaveLength(1);
    expect(play.mock.contexts[0]).toBe(playing);
    expect(playing.currentTime).toBe(1.5);
    expect(pool.fire("sparks")).toBe(finished);
    expect(finished.getAttribute("src")).toBe(urls.sparks);
  });

  it("returns null for a burst with no URL", () => {
    const pool = new BurstPool(urls);

    expect(pool.fire("hazeRoll")).toBeNull();
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });

  it("reuses the slot if the media fails while loading or playing", () => {
    const pool = new BurstPool(urls, 1);
    const video = pool.fire("explosion")!;
    Object.defineProperty(video, "error", { value: { code: 3 }, configurable: true });

    expect(pool.playing()).toEqual([]);
    expect(pool.fire("shock")).toBe(video);
    expect(video.getAttribute("src")).toBe(urls.shock);
  });

  it("releases its media and prevents further playback after disposal", () => {
    const pool = new BurstPool(urls, 1);
    const video = pool.fire("explosion")!;
    pool.pause();

    pool.dispose();
    pool.resume();

    expect(video.paused).toBe(true);
    expect(video.hasAttribute("src")).toBe(false);
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(1);
    expect(pool.playing()).toEqual([]);
    expect(pool.fire("shock")).toBeNull();
  });
});
