import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AudioFeatures } from "./camera";
import { VfxLayers } from "./vfx";

const quiet: AudioFeatures = { bass: 0.1, mid: 0, high: 0, energy: 0.1, beat: false, beatStrength: 0 };
const kick: AudioFeatures = { ...quiet, bass: 0.9, beat: true, beatStrength: 0.95 };

describe("VfxLayers", () => {
  let root: HTMLElement;
  let front: HTMLElement;
  let embers: HTMLElement;
  let play: Mock<() => Promise<void>>;

  beforeEach(() => {
    play = vi.fn<() => Promise<void>>(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    root = document.createElement("div");
    front = document.createElement("canvas");
    front.className = "scene-front";
    root.append(document.createElement("canvas"), front);
    embers = document.createElement("div");
  });

  afterEach(() => vi.restoreAllMocks());

  const make = () => new VfxLayers({ rays: "r.mp4", shock: "s.mp4", embers: "e.mp4", surge: "u.mp4" }, root, front, embers);

  it("puts light behind the figure, sparks in front and the surge on top", () => {
    make();
    const order = [...root.children].map((el) => el.className);
    expect(order.indexOf("vfx vfx-rays")).toBeLessThan(order.indexOf(front.className));
    expect(order.indexOf("vfx vfx-shock")).toBeLessThan(order.indexOf(front.className));
    expect(order.at(-1)).toBe("vfx vfx-surge");
    expect(embers.querySelector(".vfx-embers")).not.toBeNull();
  });

  it("fires a shockwave on a hard kick, at most once per cooldown", () => {
    const vfx = make();
    const shock = root.querySelector<HTMLVideoElement>(".vfx-shock")!;
    play.mockClear();
    vfx.audio(kick, 1, 10);
    vfx.audio(kick, 1, 10.5);
    expect(play.mock.contexts.filter((el) => el === shock)).toHaveLength(1);
    vfx.audio(kick, 1, 12);
    expect(play.mock.contexts.filter((el) => el === shock)).toHaveLength(2);
  });

  it("lets a burst play out instead of rewinding it on the next kick", () => {
    const vfx = make();
    const shock = root.querySelector<HTMLVideoElement>(".vfx-shock")!;
    play.mockClear();
    vfx.audio(kick, 1, 10);
    Object.defineProperty(shock, "paused", { value: false, configurable: true });
    vfx.audio(kick, 1, 12);
    expect(play.mock.contexts.filter((el) => el === shock)).toHaveLength(1);
    Object.defineProperty(shock, "paused", { value: true, configurable: true });
    vfx.audio(kick, 1, 14);
    expect(play.mock.contexts.filter((el) => el === shock)).toHaveLength(2);
  });

  it("ignores soft beats", () => {
    const vfx = make();
    play.mockClear();
    vfx.audio({ ...kick, beatStrength: 0.4 }, 0.4, 10);
    expect(play).not.toHaveBeenCalled();
  });

  it("removes every clip on dispose", () => {
    const vfx = make();
    vfx.dispose();
    expect(root.querySelectorAll(".vfx")).toHaveLength(0);
    expect(embers.querySelectorAll(".vfx")).toHaveLength(0);
  });
});
