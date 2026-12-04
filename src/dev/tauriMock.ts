/**
 * Dev-only stand-in for the Tauri bridge, so control.html and editor.html can be
 * checked in a plain browser tab. Commands work on an in-memory config.
 */
type Handler = (event: { event: string; payload: unknown }) => void;

const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const config: Record<string, any> = {
  background: null,
  vinyl: rect(0.02, 0.72, 0.14, 0.25),
  lyrics: rect(0.3, 0.5, 0.4, 0.1),
  autostart: true,
  scene: "crown",
  font: null,
  motion: "instagram",
  scene_layouts: {},
  clock: { enabled: true, rect: rect(0.7, 0.05, 0.26, 0.16) },
  nickname: { text: "orys", font: null, style: "glow", colour: null, rect: rect(0.05, 0.05, 0.3, 0.1) },
  fullscreen: false,
  language: new URLSearchParams(location.search).get("lang"),
};
const callbacks = new Map<number, Handler>();
let playing = true;
let volume = 0.6;
const listeners = new Map<string, number[]>();
let nextId = 1;
let paused = false;

function emit(event: string, payload: unknown): void {
  for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, payload });
}

const SETTING_KEYS: Record<string, (value: any) => void> = {
  scene: (v) => (config.scene = v),
  font: (v) => (config.font = v),
  motion: (v) => (config.motion = v),
  clockEnabled: (v) => (config.clock.enabled = v),
  nicknameText: (v) => (config.nickname.text = String(v).trim().slice(0, 40)),
  nicknameFont: (v) => (config.nickname.font = v),
  nicknameStyle: (v) => (config.nickname.style = v),
  nicknameColour: (v) => (config.nickname.colour = v),
  fullscreen: (v) => (config.fullscreen = v),
  language: (v) => (config.language = v === "tr" || v === "en" ? v : null),
};

async function invoke(cmd: string, args: any = {}): Promise<unknown> {
  (window as any).__mockCalls.push([cmd, args]);
  switch (cmd) {
    case "plugin:event|listen": {
      const list = listeners.get(args.event) ?? [];
      list.push(args.handler);
      listeners.set(args.event, list);
      return nextId++;
    }
    case "plugin:event|unlisten":
      return null;
    case "get_config":
      return structuredClone(config);
    case "set_setting":
      SETTING_KEYS[args.setting.key]?.(args.setting.value);
      emit("config-changed", structuredClone(config));
      return structuredClone(config);
    case "save_layout": {
      const { scene, vinyl, lyrics, clock, nickname } = args.layout;
      if (scene) config.scene_layouts[scene] = { vinyl, lyrics };
      else Object.assign(config, { vinyl, lyrics });
      config.clock.rect = clock;
      config.nickname.rect = nickname;
      emit("config-changed", structuredClone(config));
      return structuredClone(config);
    }
    case "reset_layout":
      if (args.scene) delete config.scene_layouts[args.scene];
      return structuredClone(config);
    case "request_media_snapshot":
      emit("track-changed", { title: "Yin Yang", artist: "Motive", album: "Yin Yang", durationMs: 200000, coverPath: null });
      emit("playback-state", { playing, positionMs: 61000, updatedAtMs: Date.now() });
      return;
    case "media_toggle":
      playing = !playing;
      emit("playback-state", { playing, positionMs: 61000, updatedAtMs: Date.now() });
      return;
    case "media_next":
    case "media_previous":
      return;
    case "media_seek":
      emit("playback-state", { playing, positionMs: args.positionMs, updatedAtMs: Date.now() });
      return;
    case "get_spotify_volume":
      return volume;
    case "set_spotify_volume":
      volume = args.level;
      return true;
    case "system_language":
      return navigator.language.toLowerCase().startsWith("tr") ? "tr" : "en";
    case "get_autostart":
      return config.autostart;
    case "set_autostart":
      config.autostart = args.enabled;
      return args.enabled;
    case "get_manual_pause":
      return paused;
    case "set_manual_pause":
      paused = args.paused;
      emit("manual-pause", paused);
      return null;
    case "background_dir":
      return "C:/mock";
    default:
      return null;
  }
}

(window as any).__mockCalls = [];
(window as any).__TAURI_INTERNALS__ = {
  invoke,
  transformCallback(cb: Handler) {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  },
  unregisterCallback(id: number) {
    callbacks.delete(id);
  },
  convertFileSrc: (path: string) => path,
  metadata: { currentWindow: { label: "control" }, currentWebview: { windowLabel: "control", label: "control" } },
};
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
export {};
