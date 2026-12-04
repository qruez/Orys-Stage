import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackgroundLayer } from "./background";

describe("BackgroundLayer", () => {
  let root: HTMLElement;
  let layer: BackgroundLayer;

  beforeEach(() => {
    root = document.createElement("div");
    layer = new BackgroundLayer(root);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("creates a muted, looping, inline autoplay video", () => {
    layer.set({ kind: "video", url: "/background.webm" });

    const video = root.querySelector("video.bg-media") as HTMLVideoElement;
    expect(video).toMatchObject({
      muted: true, defaultMuted: true, loop: true, playsInline: true, autoplay: true,
    });
    expect(video.hasAttribute("disablepictureinpicture")).toBe(true);
    expect(video.getAttribute("src")).toBe("/background.webm");
  });

  it("creates a decorative, asynchronously decoded image", () => {
    layer.set({ kind: "image", url: "/background.avif" });

    const image = root.querySelector("img.bg-media");
    expect(image?.getAttribute("decoding")).toBe("async");
    expect(image?.getAttribute("alt")).toBe("");
    expect(image?.getAttribute("src")).toBe("/background.avif");
    expect(root.classList.contains("is-empty")).toBe(false);
  });

  it("pauses the current video and handles a rejected play on resume", () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new Error("Blocked"));
    layer.set({ kind: "video", url: "/background.mp4" });
    const video = root.querySelector("video");

    layer.pause();
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledOnce();
    expect(vi.mocked(HTMLMediaElement.prototype.pause).mock.contexts[0]).toBe(video);

    layer.resume();
    expect(play).toHaveBeenCalledOnce();
    expect(play.mock.contexts[0]).toBe(video);
  });

  it("pauses video selected while the layer is already paused", () => {
    layer.pause();
    layer.set({ kind: "video", url: "/background.mp4" });

    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledOnce();
    expect(vi.mocked(HTMLMediaElement.prototype.pause).mock.contexts[0]).toBe(root.querySelector("video"));
  });

  it("marks an empty background", () => {
    layer.set(null);
    expect(root.classList.contains("is-empty")).toBe(true);
  });

  it("crossfades the former media and removes it on transition end", () => {
    layer.set({ kind: "image", url: "/first.jpg" });
    const first = root.firstElementChild!;
    layer.set({ kind: "image", url: "/second.jpg" });

    expect(first.classList.contains("is-leaving")).toBe(true);
    expect(root.children).toHaveLength(2);

    first.dispatchEvent(new Event("transitionend"));
    expect(root.contains(first)).toBe(false);
    expect(root.querySelector("img")?.getAttribute("src")).toBe("/second.jpg");
  });

  it("removes the leaving media after 1500 ms if no transition ends", () => {
    vi.useFakeTimers();
    layer.set({ kind: "image", url: "/first.jpg" });
    layer.set(null);

    vi.advanceTimersByTime(1499);
    expect(root.children).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(root.children).toHaveLength(0);
  });

  it("keeps the current element when the configured media is unchanged", () => {
    layer.set({ kind: "image", url: "/background.jpg" });
    const original = root.firstElementChild;
    layer.set({ kind: "image", url: "/background.jpg" });

    expect(root.children).toHaveLength(1);
    expect(root.firstElementChild).toBe(original);
  });
});
