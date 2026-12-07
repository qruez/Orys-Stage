/**
 * Dev-only stand-in for the Tauri bridge, so control.html and editor.html can be
 * checked in a plain browser tab. Commands work on an in-memory config.
 */
import { AMBIENT_TIMING } from "../scene/ambient";
import { AMBIENT_DEFAULTS, FOCUS_DEFAULTS, LYRIC_DEFAULTS } from "../scene/appearance";
import { clampEdgeLight, DEFAULT_EDGE_LIGHT } from "../scene/edgeLightSettings";
import { AMBIENT_SCENE_ID } from "../scenes/scenes";

type Handler = (event: { event: string; payload: unknown }) => void;

const params = new URLSearchParams(location.search);
const scene = params.get("scene") ?? "crown";
const ambientPreview = scene === AMBIENT_SCENE_ID;
const startPosition = ambientPreview ? 0 : 61_000;
const lyricsStart = ambientPreview
  ? 1000 * Object.values(AMBIENT_TIMING).reduce((total, phase) => total + phase, 0)
  : startPosition;
const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const config: Record<string, any> = {
  background: null,
  vinyl: rect(0.02, 0.72, 0.14, 0.25),
  lyrics: rect(0.3, 0.5, 0.4, 0.1),
  autostart: true,
  scene,
  font: null,
  motion: params.get("motion") ?? "instagram",
  lyricAppearance: { ...LYRIC_DEFAULTS },
  focusAppearance: { ...FOCUS_DEFAULTS },
  motionSpeed: {},
  ambientAppearance: { ...AMBIENT_DEFAULTS },
  scene_layouts: {},
  clock: { enabled: true, rect: rect(0.7, 0.05, 0.26, 0.16) },
  nickname: { text: "orys", font: null, style: "glow", colour: null, rect: rect(0.05, 0.05, 0.3, 0.1) },
  fullscreen: false,
  queue: true,
  queueCovers: true,
  edgeGlow: true,
  edgeLight: { ...DEFAULT_EDGE_LIGHT },
  language: params.get("lang"),
};
/** A few sung lines, starting after the ambient intro in that preview. */
const lyricLines = [
  "don't make mistakes I'm not afraid anymore",
  "you longed for a brand new person",
  "like a feeling that I never felt before",
  "and I care for the same old things",
  "hold me close until the morning comes",
].map((text, n, all) => {
  const words = text.split(" ");
  const start = lyricsStart
    + all.slice(0, n).reduce((sum, line) => sum + (line.split(" ").length * 380 + 700), 0);
  return {
    start_ms: start,
    end_ms: start + words.length * 380 + 500,
    text,
    word_timed: true,
    words: words.map((word, i) => ({ text: word, start_ms: start + i * 380, end_ms: start + i * 380 + 340 })),
  };
});
/** Songs in several scripts, to see how the queue panel sets them. */
const queue = {
  now: { title: "Yin Yang", artists: ["Motive"] },
  next: [
    { title: "Teeth", artists: ["5 Seconds of Summer"] },
    { title: "夜に駆ける", artists: ["YOASOBI"] },
    { title: "مرحبا يا قمر", artists: ["فنان"] },
    { title: "Çok Uzun Bir Şarkı Adı Ki Kutuya Sığmasın Diye Böyle Yazıldı", artists: ["Sanatçı Bir", "Sanatçı İki"] },
    { title: "Come Home", artists: ["Jace June"] },
  ],
};
/** A made-up groove: tempo drifts between 90 and 150 bpm, with calm and loud parts, so the light has something to follow. */
let groovePhase = 0;
let grooveLast = performance.now() / 1000;
setInterval(() => {
  const t = performance.now() / 1000;
  const dt = t - grooveLast;
  grooveLast = t;
  const bpm = 120 + 30 * Math.sin(t * 0.06);
  const before = groovePhase;
  groovePhase += (dt * bpm) / 60;
  const beat = Math.floor(groovePhase) !== Math.floor(before);
  const beatPhase = groovePhase % 1;
  const chorus = (Math.sin(t * 0.35) + 1) / 2;
  const bass = Math.min(1, 0.15 + chorus * 0.3 + (beat ? 0.5 : Math.exp(-beatPhase * 6) * 0.35) * (0.4 + chorus * 0.6));
  const mid = 0.3 + 0.25 * Math.sin(t * 1.7) + chorus * 0.25;
  const high = 0.15 + 0.3 * Math.abs(Math.sin(t * 7)) * (0.3 + chorus * 0.7);
  const energy = Math.min(1, 0.1 + chorus * 0.55 + (bass + mid + high) / 6);
  emit("audio-frame", { bass, mid: Math.max(0, mid), high, energy, beat, beatStrength: beat ? 0.5 + chorus * 0.5 : 0 });
}, 33);
(window as any).__mockQueue = (next: unknown[]) => emit("queue-update", { now: queue.now, next });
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
  clearBackground: () => (config.background = null),
  font: (v) => (config.font = v),
  motion: (v) => (config.motion = v),
  motionSpeed: ({ style, speed }) => (config.motionSpeed[style] = speed),
  lyricScale: (v) => (config.lyricAppearance.scale = v),
  lyricLineSpacing: (v) => (config.lyricAppearance.lineSpacing = v),
  lyricLetterSpacing: (v) => (config.lyricAppearance.letterSpacing = v),
  lyricWeight: (v) => (config.lyricAppearance.weight = v),
  lyricAlignment: (v) => (config.lyricAppearance.alignment = v),
  lyricColourMode: (v) => (config.lyricAppearance.colourMode = v),
  lyricColour: (v) => (config.lyricAppearance.colour = v),
  lyricAccentMode: (v) => (config.lyricAppearance.accentMode = v),
  lyricAccent: (v) => (config.lyricAppearance.accent = v),
  focusFollowCover: (v) => (config.focusAppearance.followCover = v),
  focusSungColour: (v) => (config.focusAppearance.sungColour = v),
  focusUnsungLevel: (v) => (config.focusAppearance.unsungLevel = v),
  focusGlowColour: (v) => (config.focusAppearance.glowColour = v),
  focusGlowStrength: (v) => (config.focusAppearance.glowStrength = v),
  ambientBlur: (v) => (config.ambientAppearance.blur = v),
  ambientScrim: (v) => (config.ambientAppearance.scrim = v),
  ambientHold: (v) => (config.ambientAppearance.hold = v),
  ambientIntro: (v) => (config.ambientAppearance.intro = v),
  clockEnabled: (v) => (config.clock.enabled = v),
  nicknameText: (v) => (config.nickname.text = String(v).trim().slice(0, 40)),
  nicknameFont: (v) => (config.nickname.font = v),
  nicknameStyle: (v) => (config.nickname.style = v),
  nicknameColour: (v) => (config.nickname.colour = v),
  fullscreen: (v) => (config.fullscreen = v),
  queue: (v) => (config.queue = v),
  queueCovers: (v) => (config.queueCovers = v),
  queueCount: (v) => (config.queueCount = v),
  edgeGlow: (v) => (config.edgeGlow = v),
  edgeLight: (v) => (config.edgeLight = clampEdgeLight({ ...config.edgeLight, ...v })),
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
    case "plugin:event|emit":
      emit(args.event, args.payload);
      return null;
    case "plugin:app|version":
      return "0.1.0";
    case "get_config":
      return structuredClone(config);
    case "set_setting":
    case "set_settings":
      for (const setting of args.settings ?? [args.setting]) SETTING_KEYS[setting.key]?.(setting.value);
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
    case "read_cover":
      return (await fetch(String(args.path))).arrayBuffer();
    case "request_media_snapshot":
      emit("track-changed", {
        title: "Yin Yang",
        artist: "Motive",
        album: "Yin Yang",
        durationMs: 200_000,
        coverPath: ambientPreview ? "/scenes/crown/live/backdrop.webp" : null,
      });
      emit("lyrics", { lines: lyricLines });
      emit("playback-state", { playing, positionMs: startPosition, updatedAtMs: Date.now() });
      emit("queue-update", queue);
      return;
    case "media_toggle":
      playing = !playing;
      emit("playback-state", { playing, positionMs: startPosition, updatedAtMs: Date.now() });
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
