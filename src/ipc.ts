import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { EdgeLightSettings } from "./scene/edgeLightSettings";
import type { MotionStyle } from "./scene/motionStyle";

export interface Word {
  start_ms: number;
  text: string;
}

export interface LyricLine {
  start_ms: number;
  end_ms: number;
  text: string; // "" marks an instrumental gap.
  words: Word[];
  /** Word times are real (enhanced LRC), not spread by length. */
  word_timed?: boolean;
}

export interface PlaybackState {
  playing: boolean;
  positionMs: number;
  updatedAtMs: number; // Unix epoch milliseconds.
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type BackgroundKind = "image" | "video";

export interface Background {
  kind: BackgroundKind;
  file: string;
}

export interface Config {
  background: Background | null;
  vinyl: Rect;
  lyrics: Rect;
  autostart: boolean;
  scene?: string | null;
  /** Lyric font id (src/scene/fonts.ts), or null for the built-in fonts. */
  font?: string | null;
  /** Motion style id, or null for Instagram. */
  motion?: string | null;
  lyricAppearance?: Partial<LyricAppearance>;
  focusAppearance?: Partial<FocusAppearance>;
  motionSpeed?: Partial<Record<MotionStyle, number>>;
  ambientAppearance?: Partial<AmbientAppearance>;
  /** Edited box positions per scene id; a scene without one uses its own layout. */
  scene_layouts?: Record<string, Boxes>;
  clock?: ClockConfig;
  nickname?: NicknameConfig;
  /** Full-screen look: the taskbar turns see-through. */
  fullscreen?: boolean;
  /** Show the next songs from Spotify's queue next to the card. */
  queue?: boolean;
  /** Look up covers for the queued songs (sends their titles to Apple's iTunes Search). */
  queueCovers?: boolean;
  queueCount?: number;
  /** A light along the screen edges that swells and shifts colour with the music. */
  edgeGlow?: boolean;
  edgeLight?: Partial<EdgeLightSettings>;
  /** UI language: "tr", "en", or null to follow Windows. */
  language?: string | null;
}

export interface LyricAppearance {
  scale: number;
  lineSpacing: number;
  letterSpacing: number;
  weight: number;
  alignment: "left" | "center" | "right";
  colourMode: "auto" | "scene" | "custom";
  colour: string;
  accentMode: "auto" | "custom";
  accent: string;
}

export interface FocusAppearance {
  followCover: boolean;
  sungColour: string;
  unsungLevel: number;
  glowColour: string;
  glowStrength: number;
}

export interface AmbientAppearance {
  blur: number;
  scrim: number;
  hold: number;
  intro: boolean;
}

/** Temporary presentation overrides from the control window. The empty patch ends a preview. */
export type ConfigPreview = Pick<Config, "lyricAppearance" | "focusAppearance" | "motionSpeed" | "ambientAppearance" | "queueCount" | "edgeLight"> & {
  nickname?: Partial<Pick<NicknameConfig, "text" | "colour">>;
};

export interface Boxes {
  vinyl: Rect;
  lyrics: Rect;
}

export interface ClockConfig {
  enabled: boolean;
  rect: Rect;
}

export type NicknameStyle = "glow" | "outline" | "solid" | "chrome";

export interface NicknameConfig {
  text: string;
  font: string | null;
  style: NicknameStyle | string;
  /** "#rrggbb", or null to follow the song colour. */
  colour: string | null;
  rect: Rect;
}

/** Box positions from the editor for one scene (null = the plain wallpaper). */
export interface LayoutSave {
  scene: string | null;
  vinyl: Rect;
  lyrics: Rect;
  clock: Rect;
  nickname: Rect;
}

/** One change from the control window, matching `Setting` in src-tauri/src/config.rs. */
export type Setting =
  | { key: "scene"; value: string | null }
  | { key: "clearBackground"; value: null }
  | { key: "font"; value: string | null }
  | { key: "motion"; value: string | null }
  | { key: "lyricScale" | "lyricLineSpacing" | "lyricLetterSpacing" | "lyricWeight"; value: number }
  | { key: "lyricAlignment"; value: LyricAppearance["alignment"] }
  | { key: "lyricColourMode"; value: LyricAppearance["colourMode"] }
  | { key: "lyricAccentMode"; value: LyricAppearance["accentMode"] }
  | { key: "lyricColour" | "lyricAccent" | "focusSungColour" | "focusGlowColour"; value: string }
  | { key: "focusUnsungLevel" | "focusGlowStrength" | "ambientBlur" | "ambientScrim" | "ambientHold" | "queueCount"; value: number }
  | { key: "focusFollowCover" | "ambientIntro"; value: boolean }
  | { key: "motionSpeed"; value: { style: MotionStyle; speed: number } }
  | { key: "clockEnabled"; value: boolean }
  | { key: "nicknameText"; value: string }
  | { key: "nicknameFont"; value: string | null }
  | { key: "nicknameStyle"; value: string }
  | { key: "nicknameColour"; value: string | null }
  | { key: "fullscreen"; value: boolean }
  | { key: "queue"; value: boolean }
  | { key: "queueCovers"; value: boolean }
  | { key: "edgeGlow"; value: boolean }
  | { key: "edgeLight"; value: Partial<EdgeLightSettings> }
  | { key: "language"; value: string | null };

export interface TrackChanged {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  coverPath: string | null;
}

/** One song of Spotify's queue, as read from the desktop app. */
export interface QueueItem {
  title: string;
  artists: string[];
  /** A cover picture's address, once one was found. */
  cover?: string | null;
}

export interface QueueState {
  now: QueueItem | null;
  next: QueueItem[];
}

export interface LyricsEvt {
  trackKey: string;
  lines: LyricLine[] | null;
}

export const getConfig = () => invoke<Config>("get_config");
export const saveLayout = (layout: LayoutSave) => invoke<Config>("save_layout", { layout });
export const resetLayout = (scene: string | null) => invoke<Config>("reset_layout", { scene });
export const setSetting = (setting: Setting) => invoke<Config>("set_setting", { setting });
export const setSettings = (settings: Setting[]) => invoke<Config>("set_settings", { settings });
export const publishConfigPreview = (patch: ConfigPreview) => emit("config-preview", patch);
export const pickBackground = () => invoke<Config | null>("pick_background");
export const backgroundDir = () => invoke<string>("background_dir");
export const requestMediaSnapshot = () => invoke<void>("request_media_snapshot");
export const requestPauseState = () => invoke<void>("request_pause_state");
export const setManualPause = (paused: boolean) => invoke<void>("set_manual_pause", { paused });
export const getManualPause = () => invoke<boolean>("get_manual_pause");
export const closeControl = () => invoke<void>("close_control");
export const closeEditor = () => invoke<void>("close_editor");
export const showEditor = () => invoke<void>("show_editor");
export const quitApp = () => invoke<void>("quit_app");
/** Where the widget is, as fractions of the screen, so the desktop mouse hook knows what to catch. */
export const setPointerZone = (zone: { x: number; y: number; w: number; h: number } | null) =>
  invoke<void>("set_pointer_zone", { zone });
export const mediaToggle = () => invoke<void>("media_toggle");
export const mediaNext = () => invoke<void>("media_next");
export const mediaPrevious = () => invoke<void>("media_previous");
export const mediaSeek = (positionMs: number) => invoke<void>("media_seek", { positionMs });
/** Spotify's mixer volume, 0 to 1, or null while Spotify has no audio session yet. */
export const getSpotifyVolume = () => invoke<number | null>("get_spotify_volume");
export const setSpotifyVolume = (level: number) => invoke<boolean>("set_spotify_volume", { level });
export const getAutostart = () => invoke<boolean>("get_autostart");
/** The Windows display language as the app reads it: "tr" or "en". */
export const systemLanguage = () => invoke<string>("system_language");
export const setAutostart = (enabled: boolean) => invoke<boolean>("set_autostart", { enabled });

function onPayload<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  return listen<T>(event, ({ payload }) => handler(payload));
}

export const onConfigChanged = (handler: (cfg: Config) => void) => onPayload("config-changed", handler);
export const onConfigPreview = (handler: (patch: ConfigPreview) => void) => onPayload("config-preview", handler);
export const onTrackChanged = (handler: (track: TrackChanged) => void) => onPayload("track-changed", handler);
/** The cover arrived after its track; the track itself is unchanged. */
export const onCoverChanged = (handler: (event: { coverPath: string }) => void) => onPayload("cover-changed", handler);
export const onPlaybackState = (handler: (state: PlaybackState) => void) => onPayload("playback-state", handler);
export const onQueue = (handler: (state: QueueState) => void) => onPayload("queue-update", handler);
export const onLyrics = (handler: (event: LyricsEvt) => void) => onPayload("lyrics", handler);
export interface DesktopPointer {
  kind: "move" | "down" | "up" | "leave";
  x: number;
  y: number;
}
export const onDesktopPointer = (handler: (event: DesktopPointer) => void) => onPayload("desktop-pointer", handler);
export const onIdle = (handler: () => void) => listen("idle", () => handler());
export const onPause = (handler: () => void) => listen("pause", () => handler());
export const onResume = (handler: () => void) => listen("resume", () => handler());
export const onAudioFrame = (handler: (frame: import("./scenes/camera").AudioFeatures) => void) =>
  onPayload("audio-frame", handler);
export const onManualPause = (handler: (paused: boolean) => void) => onPayload("manual-pause", handler);
export const onEditorOpen = (handler: () => void) => listen("editor-open", () => handler());

const coverBlobs = new Map<string, string>();
const pendingCovers = new Map<string, Promise<ArrayBuffer>>();
const COVER_LIMIT = 6;

/** A cached cover as a blob address. Read over IPC because the asset protocol returns 403 for it. */
export async function coverUrl(path: string, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return null;
  const known = coverBlobs.get(path);
  if (known !== undefined) {
    coverBlobs.delete(path);
    coverBlobs.set(path, known);
    return known;
  }
  let pending = pendingCovers.get(path);
  if (!pending) {
    pending = invoke<ArrayBuffer>("read_cover", { path }).finally(() => pendingCovers.delete(path));
    pendingCovers.set(path, pending);
  }
  const bytes = await pending;
  if (signal?.aborted) return null;
  // Another caller awaiting the same read may have already created the URL.
  const url = coverBlobs.get(path) ?? URL.createObjectURL(new Blob([bytes]));
  coverBlobs.delete(path);
  coverBlobs.set(path, url);
  for (const [old, oldUrl] of coverBlobs) {
    if (coverBlobs.size <= COVER_LIMIT) break;
    coverBlobs.delete(old);
    URL.revokeObjectURL(oldUrl);
  }
  return url;
}

export function fileUrl(path: string): string {
  return convertFileSrc(path);
}
