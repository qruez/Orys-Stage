import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("cover URL cache", () => {
  const create = vi.fn();
  const revoke = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.mocked(invoke).mockReset().mockResolvedValue(new ArrayBuffer(1));
    let id = 0;
    create.mockReset().mockImplementation(() => `blob:${++id}`);
    revoke.mockReset();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shares concurrent cover reads and creates just one URL", async () => {
    const { coverUrl } = await import("./ipc");
    const first = coverUrl("same");
    const second = coverUrl("same");
    expect(await Promise.all([first, second])).toEqual(["blob:1", "blob:1"]);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("read_cover", { path: "same" });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("refreshes access order and revokes the least recently used URL on eviction", async () => {
    const { coverUrl } = await import("./ipc");
    const initial = await Promise.all(Array.from({ length: 6 }, (_, index) => coverUrl(String(index))));
    expect(await coverUrl("0")).toBe(initial[0]);
    await coverUrl("6");
    expect(revoke).toHaveBeenCalledExactlyOnceWith(initial[1]);
    expect(await coverUrl("0")).toBe(initial[0]);
    expect(await coverUrl("1")).not.toBe(initial[1]);
    expect(revoke.mock.calls).toEqual([[initial[1]], [initial[2]]]);
  });

  it("does not allocate a URL for an aborted request, and retries failed reads", async () => {
    const { coverUrl } = await import("./ipc");
    const controller = new AbortController();
    const obsolete = coverUrl("obsolete", controller.signal);
    controller.abort();
    expect(await obsolete).toBeNull();
    expect(create).not.toHaveBeenCalled();
    vi.mocked(invoke).mockRejectedValueOnce(new Error("unavailable"));
    await expect(coverUrl("retry")).rejects.toThrow("unavailable");
    expect(await coverUrl("retry")).toBe("blob:1");
  });
});
