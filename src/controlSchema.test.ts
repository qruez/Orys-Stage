import { describe, expect, it } from "vitest";
import ranges from "../src-tauri/tests/fixtures/edge_light_ranges.json";
import { DEFAULT_EDGE_LIGHT, EDGE_LIGHT_OPTIONS, PRESETS, RANGES } from "./scene/edgeLightSettings";
import { addPreview, CONTROLS, GROUPS, SECTIONS, sectionInputs, settingFor, type ControlState } from "./controlSchema";
import { DICTIONARIES } from "./i18n";
import type { ConfigPreview } from "./ipc";
import { MOTION_STYLES } from "./scene/motionStyle";

const rect = { x: 0, y: 0, w: 1, h: 1 };
const oldConfig: ControlState = {
  config: { background: null, vinyl: rect, lyrics: rect, autostart: false },
  autostart: false,
  pause: false,
};

describe("control registry", () => {
  it("has unique IDs, translated text and one write path for every setting", () => {
    expect(new Set(CONTROLS.map(({ id }) => id)).size).toBe(CONTROLS.length);
    for (const control of CONTROLS) {
      for (const dictionary of Object.values(DICTIONARIES)) {
        expect(dictionary[control.label]).toBeTruthy();
        expect(dictionary[control.hint]).toBeTruthy();
      }
      if (control.kind === "action") continue;
      expect(control.read(oldConfig), control.id).toEqual(control.default);
      expect(Boolean(settingFor(control)) !== Boolean(control.target), control.id).toBe(true);
      if (control.kind === "range") {
        expect(control.default).toBeGreaterThanOrEqual(control.min);
        expect(control.default).toBeLessThanOrEqual(control.max);
        expect(control.step).toBeGreaterThan(0);
      }
      if ("options" in control) {
        expect(control.options.some(({ value }) => value === control.default), control.id).toBe(true);
      }
    }
  });

  it("routes section resets through all registered inputs, including hidden fields", () => {
    expect(SECTIONS.flatMap(({ id }) => sectionInputs(id))).toHaveLength(CONTROLS.filter(({ kind }) => kind !== "action").length);
    expect(sectionInputs("lyrics").map(({ id }) => id)).toContain("focusGlowColour");
    expect(sectionInputs("light").some(({ group, id }) => GROUPS[group].section === "light" && id === "edgeGlow")).toBe(true);
    expect(sectionInputs("scenes").find(({ id }) => id === "ambientHold")).toBeDefined();
  });

  it("registers every Edge Light field with matching ranges and choices", () => {
    const controls = sectionInputs("light");
    expect(controls.map(({ id }) => id).sort()).toEqual([
      "edgeGlow", ...Object.keys(DEFAULT_EDGE_LIGHT).map((key) => `edgeLight-${key}`),
    ].sort());
    expect(RANGES).toEqual(ranges);
    for (const [key, range] of Object.entries(ranges)) {
      expect(controls.find(({ id }) => id === `edgeLight-${key}`)).toMatchObject({
        kind: "range", ...range,
      });
    }
    for (const [key, options] of Object.entries(EDGE_LIGHT_OPTIONS)) {
      const control = controls.find(({ id }) => id === `edgeLight-${key}`)!;
      if (key === "tempoLock") expect(control.kind).toBe("toggle");
      else {
        expect(control.kind).toBe("segments");
        expect("options" in control && control.options.map(({ value }) => value)).toEqual(options.map(String));
      }
    }
    expect(controls.find(({ id }) => id === "edgeLight-customColour")?.kind).toBe("colour");
  });

  it("sends full named presets and partial custom edits through the same preview and commit bindings", () => {
    const input = (key: string) => sectionInputs("light").find(({ id }) => id === `edgeLight-${key}`)!;
    for (const [id, preset] of Object.entries(PRESETS)) {
      const patch: ConfigPreview = {};
      const state = { ...oldConfig, config: { ...oldConfig.config, edgeLight: preset } };
      expect(settingFor(input("preset"), id)).toEqual({ key: "edgeLight", value: preset });
      addPreview(patch, input("preset"), id);
      expect(patch.edgeLight).toEqual(preset);
      for (const [key, value] of Object.entries(preset)) {
        const control = input(key);
        expect(control.read(state)).toBe(control.kind === "segments" ? String(value) : value);
      }
    }
    const patch: ConfigPreview = {};
    addPreview(patch, input("lapBars"), "8");
    addPreview(patch, input("customColour"), "#ABCDEF");
    expect(patch.edgeLight).toEqual({ lapBars: 8, customColour: "#abcdef", preset: "custom" });
    expect(settingFor(input("fpsCap"), "30")).toEqual({ key: "edgeLight", value: { fpsCap: 30, preset: "custom" } });
    expect(settingFor(input("preset"), "custom")).toEqual({ key: "edgeLight", value: { preset: "custom" } });
  });

  it("stores each motion speed independently and exposes only the selected slider", () => {
    for (const style of MOTION_STYLES) {
      const sliders = sectionInputs("lyrics").filter(({ id }) => id.startsWith("motionSpeed-"));
      const visible = sliders.filter(({ visible }) => visible?.((id) => id === "motion" ? style : undefined));
      expect(visible).toHaveLength(1);
      expect(settingFor(visible[0], 1.5)).toEqual({ key: "motionSpeed", value: { style, speed: 1.5 } });
      expect(settingFor(visible[0])).toEqual({ key: "motionSpeed", value: { style, speed: 1 } });
    }
  });

  it("retains a custom colour while its source mode changes", () => {
    const colour = sectionInputs("lyrics").find(({ id }) => id === "lyricColour")!;
    const state = { ...oldConfig, config: { ...oldConfig.config, lyricAppearance: { colour: "#abc123" } } };
    expect(colour.visible?.(() => "auto")).toBe(false);
    expect(colour.visible?.(() => "custom")).toBe(true);
    expect(colour.read(state)).toBe("#abc123");
    expect(settingFor(colour)).toEqual({ key: "lyricColour", value: "#faf5ed" });
  });

  it("builds a transient patch for compatible registry values", () => {
    const patch: ConfigPreview = {};
    const inputs = SECTIONS.flatMap(({ id }) => sectionInputs(id));
    const input = (id: string) => inputs.find((control) => control.id === id)!;
    addPreview(patch, input("lyricScale"), "invalid");
    addPreview(patch, input("lyricScale"), 1.4);
    addPreview(patch, input("lyricLetterSpacing"), 0.04);
    addPreview(patch, input("motionSpeed-cinematic"), 1.5);
    addPreview(patch, input("focusGlowColour"), "#abc123");
    addPreview(patch, input("queueCount"), 2);
    addPreview(patch, input("scene"), "crown");
    expect(patch).toEqual({
      lyricAppearance: { scale: 1.4, letterSpacing: 0.04 },
      motionSpeed: { cinematic: 1.5 },
      focusAppearance: { glowColour: "#abc123" },
      queueCount: 2,
    });
    expect(settingFor(input("background"))).toEqual({ key: "clearBackground", value: null });
  });
});
