import { afterEach, expect, it, vi } from "vitest";
import editorHtml from "../editor.html?raw";
import type { Config } from "./ipc";

const invoke = vi.fn();
const listeners = new Map<string, () => void>();
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (path: string) => path }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: () => void) => {
    listeners.set(name, handler);
    return vi.fn();
  },
}));
vi.mock("./scene/clock", () => ({ ClockWidget: class { setEnabled() {} } }));
vi.mock("./scene/nickname", () => ({ NicknameView: class { set() {} } }));

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("keeps a draft on refocus, undoes inspector changes and saves through the existing commands", async () => {
  const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
  const config: Config = { vinyl: rect, lyrics: rect, autostart: false, background: null, motion: "focus" };
  invoke.mockImplementation(async (name: string) => name === "system_language" ? "en" : config);
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("innerWidth", 1000);
  vi.stubGlobal("innerHeight", 500);
  vi.stubGlobal("ResizeObserver", class { observe() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {} }));
  document.body.innerHTML = new DOMParser().parseFromString(editorHtml, "text/html").body.innerHTML;
  await import("./editor");
  const edit = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  await vi.waitFor(() => expect(edit("#vinyl").style.width).toBe("30%"));
  expect(edit("#lyrics").querySelector(".focus-line[data-role='current']")).not.toBeNull();
  expect(edit("#vinyl").querySelectorAll("[data-grip]")).toHaveLength(8);

  edit<HTMLButtonElement>('[data-box="lyrics"]').click();
  const x = edit<HTMLInputElement>('[data-rect="x"]');
  x.value = "24.5";
  x.dispatchEvent(new Event("change", { bubbles: true }));
  edit("#lyrics").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
  expect(edit("#lyrics").style.left).toBe("25.5%");
  listeners.get("editor-open")?.();
  expect(edit("#lyrics").style.left).toBe("25.5%");
  edit("#lyrics").dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
  expect(edit("#lyrics").style.left).toBe("24.5%");
  edit<HTMLButtonElement>("#reset").click();
  expect(edit("#lyrics").style.left).toBe("30%");
  expect(invoke).not.toHaveBeenCalledWith("reset_layout", expect.anything());
  edit<HTMLButtonElement>("#undo").click();
  expect(edit("#lyrics").style.left).toBe("24.5%");

  const scale = edit<HTMLInputElement>("#text-scale");
  scale.value = "130";
  scale.dispatchEvent(new Event("change", { bubbles: true }));
  edit<HTMLButtonElement>("#save").click();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("close_editor"));
  expect(invoke).toHaveBeenCalledWith("save_layout", {
    layout: expect.objectContaining({ scene: null, lyrics: { ...rect, x: 0.245 } }),
  });
  expect(invoke).toHaveBeenCalledWith("set_setting", { setting: { key: "lyricScale", value: 1.3 } });
});
