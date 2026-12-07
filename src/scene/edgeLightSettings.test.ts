import { describe, expect, it } from "vitest";
import {
  clampEdgeLight, DEFAULT_EDGE_LIGHT, EDGE_LIGHT_LABELS, EDGE_LIGHT_OPTION_LABELS, PRESETS, RANGES,
} from "./edgeLightSettings";

describe("edge light settings", () => {
  it("keeps the baseline for old or malformed snapshots", () => {
    for (const value of [undefined, null, true, [], "club", {}, Object.create({ speed: 2 })]) {
      expect(clampEdgeLight(value)).toEqual(DEFAULT_EDGE_LIGHT);
    }
    expect(clampEdgeLight({
      speed: NaN, smoothness: Infinity, reactivity: "1.5", colourMode: "rainbow", innerGlow: null,
      idle: "breathe", fpsCap: 144, customColour: "#abc", tempoLock: "true", lapBars: 3, preset: 1,
    })).toEqual(DEFAULT_EDGE_LIGHT);
  });

  it("clamps all sliders independently and accepts valid options", () => {
    for (const key of Object.keys(RANGES) as (keyof typeof RANGES)[]) {
      expect(clampEdgeLight({ [key]: -100 })[key]).toBe(RANGES[key].min);
      expect(clampEdgeLight({ [key]: 100 })[key]).toBe(RANGES[key].max);
    }
    expect(clampEdgeLight({
      width: 1.01, customColour: "#AA3377", colourMode: "custom", fpsCap: 30, idle: "off",
      tempoLock: true, lapBars: 8,
    })).toMatchObject({
      width: 1.01, customColour: "#aa3377", colourMode: "custom", fpsCap: 30, idle: "off",
      tempoLock: true, lapBars: 8,
    });
  });

  it("exports five complete, distinct presets and both label maps", () => {
    expect(Object.keys(PRESETS)).toEqual(["calm", "club", "cinematic", "reactive", "glass"]);
    for (const [id, settings] of Object.entries(PRESETS)) {
      expect(settings.preset).toBe(id);
      expect(settings).toEqual(clampEdgeLight(settings));
      expect(Object.keys(settings)).toEqual(Object.keys(DEFAULT_EDGE_LIGHT));
    }
    const labels = EDGE_LIGHT_OPTION_LABELS;
    expect(Object.values(labels.en.preset).slice(1)).toEqual(["Calm", "Club", "Cinematic", "Reactive", "Glass"]);
    expect(Object.values(labels.tr.preset).slice(1)).toEqual(["Sakin", "Kulüp", "Sinematik", "Tepkisel", "Cam"]);
    expect(Object.keys(EDGE_LIGHT_LABELS.en).sort()).toEqual(Object.keys(DEFAULT_EDGE_LIGHT).sort());
    expect(Object.keys(EDGE_LIGHT_LABELS.tr).sort()).toEqual(Object.keys(DEFAULT_EDGE_LIGHT).sort());
  });
});
