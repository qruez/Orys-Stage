import { beforeEach, describe, expect, it, vi } from "vitest";

const live = vi.hoisted(() => ({
  instances: [] as { setColour: ReturnType<typeof vi.fn>; fire: ReturnType<typeof vi.fn> }[],
  fail: false,
}));
const depthCtor = vi.hoisted(() => vi.fn());

vi.mock("./live/liveScene", () => ({
  LiveScene: class {
    back = { element: document.createElement("canvas") };
    front = { element: document.createElement("canvas") };
    setColour = vi.fn();
    setPose = vi.fn();
    setEnergy = vi.fn();
    fire = vi.fn();
    pause = vi.fn();
    resume = vi.fn();
    dispose = vi.fn();
    constructor() {
      if (live.fail) throw new Error("no WebGL");
      live.instances.push(this);
    }
  },
}));
vi.mock("./depth", () => ({
  DepthScene: class {
    back = { element: document.createElement("div") };
    front = { element: document.createElement("canvas") };
    dispose = vi.fn();
    pause = vi.fn();
    resume = vi.fn();
    constructor() {
      depthCtor();
    }
  },
}));
vi.mock("./vfx", () => ({ VfxLayers: class { back = []; audio = vi.fn(); dispose = vi.fn(); pause = vi.fn(); resume = vi.fn(); } }));

import { SceneStage } from "./stage";
import { sceneById } from "./scenes";

function makeStage() {
  const el = () => document.createElement("div");
  const lyrics = { onImpact: null, setEditMode: vi.fn(), setIntensity: vi.fn() };
  return new SceneStage(
    { root: el(), vinyl: el(), lyrics: el(), embers: el(), atmosphere: el() },
    lyrics as never,
    vi.fn(),
  );
}

describe("SceneStage live scenes", () => {
  beforeEach(() => {
    live.instances.length = 0;
    live.fail = false;
    depthCtor.mockClear();
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  });

  it("builds a live scene for both crown and faded", () => {
    const stage = makeStage();
    stage.set(sceneById("crown"));
    stage.set(sceneById("faded"));
    expect(live.instances).toHaveLength(2);
    expect(depthCtor).not.toHaveBeenCalled();
  });

  it("passes the song colour on, with null meaning the scene default", () => {
    const stage = makeStage();
    stage.setSongColour([10, 80, 120]);
    stage.set(sceneById("crown"));
    expect(live.instances[0].setColour).toHaveBeenCalledWith([10, 80, 120], 0);
    stage.setSongColour(null);
    expect(live.instances[0].setColour).toHaveBeenLastCalledWith(null);
  });

  it("rolls haze through on a track change", () => {
    const stage = makeStage();
    stage.set(sceneById("crown"));
    stage.trackChanged();
    expect(live.instances[0].fire).toHaveBeenCalledWith("hazeRoll");
  });

  it("fires no effect the scene has no clip for (crown keeps only haze)", () => {
    const stage = makeStage();
    stage.set(sceneById("crown"));
    stage.audio({ bass: 0.5, mid: 0.3, high: 0.2, energy: 0.6, beat: true, beatStrength: 1 });
    expect(live.instances[0].fire).not.toHaveBeenCalled();
  });

  it("falls back to the plain wallpaper when WebGL is unavailable", () => {
    live.fail = true;
    const stage = makeStage();
    vi.spyOn(console, "error").mockImplementation(() => {});
    stage.set(sceneById("crown"));
    expect(stage.active).toBeNull();
    expect(document.body.hasAttribute("data-scene")).toBe(false);
  });
});
