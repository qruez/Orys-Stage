import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import * as ipc from "./ipc";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

it("invokes the Tauri commands with the expected arguments", async () => {
  const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
  const cfg: ipc.Config = { background: null, vinyl: rect, lyrics: rect, autostart: false };
  vi.mocked(invoke)
    .mockResolvedValueOnce(cfg)
    .mockResolvedValueOnce(cfg)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce("C:/backgrounds");

  await expect(ipc.getConfig()).resolves.toBe(cfg);
  const layout = { scene: "crown", vinyl: rect, lyrics: rect, clock: rect, nickname: rect };
  await ipc.saveLayout(layout);
  await expect(ipc.pickBackground()).resolves.toBeNull();
  await expect(ipc.backgroundDir()).resolves.toBe("C:/backgrounds");
  await ipc.requestMediaSnapshot();
  await ipc.setManualPause(true);

  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["get_config"],
    ["save_layout", { layout }],
    ["pick_background"],
    ["background_dir"],
    ["request_media_snapshot"],
    ["set_manual_pause", { paused: true }],
  ]);
});

it("unwraps event payloads and returns the unlisten function", async () => {
  const unlisten = vi.fn();
  const handler = vi.fn();
  vi.mocked(listen).mockResolvedValueOnce(unlisten);

  await expect(ipc.onPlaybackState(handler)).resolves.toBe(unlisten);
  const [[eventName, dispatch]] = vi.mocked(listen).mock.calls;
  const payload = { playing: true, positionMs: 100, updatedAtMs: 200 };
  dispatch({ event: eventName, id: 1, payload });

  expect(eventName).toBe("playback-state");
  expect(handler).toHaveBeenCalledWith(payload);
});
