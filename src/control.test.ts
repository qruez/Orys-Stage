// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import markup from "../control.html?raw";
import { getConfig } from "./ipc";
import { DEFAULT_EDGE_LIGHT, PRESETS } from "./scene/edgeLightSettings";

const element = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const expectReady = () => expect(element("#workspace").inert, element("#status").textContent).toBe(false);

beforeEach(async () => {
  vi.resetModules();
  document.body.innerHTML = new DOMParser().parseFromString(markup, "text/html").body.innerHTML;
  vi.stubGlobal("ResizeObserver", class { observe() {} });
  await import("./dev/tauriMock");
});

it("applies presets immediately, previews a held drag, and saves Edge Light settings and resets", async () => {
  await import("./control");
  await vi.waitFor(expectReady);
  element("#tab-light").click();
  const preset = (id: string) => element<HTMLInputElement>(`input[name=edgeLight-preset][value=${id}]`);
  const field = (id: string) => element<HTMLInputElement>(`#control-edgeLight-${id}`);
  const strip = element(".edge-preview");
  expect(strip.parentElement?.id).toBe("panel-light");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  preset("club").click();
  expect(field("speed").valueAsNumber).toBe(PRESETS.club.speed);
  expect(field("tempoLock").checked).toBe(true);
  expect(element<HTMLInputElement>("input[name=edgeLight-lapBars]:checked").value).toBe("2");
  await vi.advanceTimersByTimeAsync(40);
  expect((await getConfig()).edgeLight).toEqual(PRESETS.club);

  const calls = (window as Window & { __mockCalls?: [string, unknown][] }).__mockCalls!;
  const saves = () => calls.filter(([command]) => command === "set_settings").length;
  const before = saves();
  const width = field("width");
  width.value = "1.5";
  width.dispatchEvent(new Event("input", { bubbles: true }));
  expect(preset("custom").checked).toBe(true);
  expect(strip.style.getPropertyValue("--edge-width")).toBe("3px");
  await vi.advanceTimersByTimeAsync(600);
  expect(saves()).toBe(before);
  expect((await getConfig()).edgeLight).toEqual(PRESETS.club);
  expect(calls).toContainEqual(["plugin:event|emit", {
    event: "config-preview", payload: { edgeLight: { width: 1.5, preset: "custom" } },
  }]);
  width.dispatchEvent(new Event("pointerup", { bubbles: true }));
  width.dispatchEvent(new Event("change", { bubbles: true }));
  await vi.advanceTimersByTimeAsync(40);
  expect(saves()).toBe(before + 1);
  expect((await getConfig()).edgeLight).toEqual({ ...PRESETS.club, width: 1.5, preset: "custom" });
  expect(calls).toContainEqual(["plugin:event|emit", { event: "config-preview", payload: {} }]);
  vi.useRealTimers();

  element("[data-setting=edgeLight-width] .reset-control").click();
  await vi.waitFor(async () => expect((await getConfig()).edgeLight?.width).toBe(DEFAULT_EDGE_LIGHT.width));
  element(".group-edgeMotion .reset-group").click();
  await vi.waitFor(async () => expect((await getConfig()).edgeLight).toEqual({
    ...DEFAULT_EDGE_LIGHT, softness: PRESETS.club.softness,
  }));
  element<HTMLInputElement>("input[name=edgeLight-colourMode][value=custom]").click();
  const colour = field("customColour");
  colour.value = "#5a57ff";
  colour.dispatchEvent(new Event("input", { bubbles: true }));
  expect(strip.style.getPropertyValue("--edge-colour")).toBe("#5a57ff");
  colour.dispatchEvent(new Event("change", { bubbles: true }));
  await vi.waitFor(async () => expect((await getConfig()).edgeLight?.customColour).toBe("#5a57ff"));
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("moves between panels by keyboard and saves and resets dependent lyric controls", async () => {
  await import("./control");
  await vi.waitFor(expectReady);
  const scenes = element("#tab-scenes");
  scenes.focus();
  scenes.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(document.activeElement).toBe(element("#tab-lyrics"));
  expect(element("#panel-scenes").hidden).toBe(true);
  expect(element("#panel-lyrics").hidden).toBe(false);

  element("#control-lyricColourMode-2").click();
  expect(element("[data-setting=lyricColour]").hidden).toBe(false);
  element("#control-motion-7").click();
  expect(document.querySelectorAll("[data-motion-preview]")).toHaveLength(9);
  expect(element("[data-setting=motionSpeed-instagram]").hidden).toBe(true);
  expect(element("[data-setting=motionSpeed-focus]").hidden).toBe(false);

  const slider = element<HTMLInputElement>("#control-motionSpeed-focus");
  await vi.waitFor(async () => expect((await getConfig()).motion).toBe("focus"));
  const calls = (window as Window & { __mockCalls?: [string, unknown][] }).__mockCalls!;
  const saves = () => calls.filter(([command]) => command === "set_settings").length;
  const before = saves();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  for (let step = 1; step <= 10; step++) {
    slider.value = (1 + step * 0.05).toFixed(2);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(320);
  }
  expect(saves()).toBe(before);
  expect(calls).toContainEqual(["plugin:event|emit", { event: "config-preview", payload: { motionSpeed: { focus: 1.5 } } }]);
  slider.dispatchEvent(new Event("pointerup", { bubbles: true }));
  await vi.advanceTimersByTimeAsync(40);
  expect(saves()).toBe(before + 1);
  expect(calls).toContainEqual(["plugin:event|emit", { event: "config-preview", payload: {} }]);
  vi.useRealTimers();
  await vi.waitFor(async () => {
    const cfg = await getConfig();
    expect(cfg.motion).toBe("focus");
    expect(cfg.motionSpeed?.focus).toBe(1.5);
    expect(cfg.lyricAppearance?.colourMode).toBe("custom");
  });

  element("#control-lyricColourMode-0").click();
  expect(element("[data-setting=lyricColour]").hidden).toBe(true);
  const dialog = element<HTMLDialogElement>("dialog");
  dialog.showModal = vi.fn(() => { dialog.open = true; });
  element("#panel-lyrics .reset-section").click();
  expect(dialog.showModal).toHaveBeenCalledOnce();
  expect(dialog.open).toBe(true);
  dialog.open = false;
  dialog.returnValue = "confirm";
  dialog.dispatchEvent(new Event("close"));
  await vi.waitFor(async () => {
    const cfg = await getConfig();
    expect(cfg.motion).toBe("instagram");
    expect(cfg.motionSpeed?.focus).toBe(1);
  });
});

it.each([
  ["lyricScale", "1.25", "1.4", "change", { lyricAppearance: { scale: 1.4 } }],
  ["focusGlowStrength", "0.65", "0.8", "blur", { focusAppearance: { glowStrength: 0.8 } }],
  ["ambientHold", "4", "5", "pointerup", { ambientAppearance: { hold: 5 } }],
  ["queueCount", "3", "4", "change", { queueCount: 4 }],
] as const)("previews %s through pauses in a drag and saves once on release", async (id, first, last, release, patch) => {
  await import("./control");
  await vi.waitFor(expectReady);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  const slider = element<HTMLInputElement>(`#control-${id}`);
  const calls = (window as Window & { __mockCalls?: [string, unknown][] }).__mockCalls!;
  const saves = () => calls.filter(([command]) => command === "set_settings");
  const before = saves().length;
  for (const value of [first, last]) {
    slider.value = value;
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(600);
    expect(saves()).toHaveLength(before);
  }
  expect(calls).toContainEqual(["plugin:event|emit", { event: "config-preview", payload: patch }]);
  slider.dispatchEvent(new Event(release, { bubbles: true }));
  await vi.advanceTimersByTimeAsync(40);
  expect(saves()).toHaveLength(before + 1);
  expect(saves().at(-1)).toEqual(["set_settings", { settings: [{ key: id, value: Number(last) }] }]);
});
