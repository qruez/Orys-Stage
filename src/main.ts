// Dev only: open /index.html?mock&scene=ambient to preview the ambient intro in a browser.
if (import.meta.env.DEV && new URLSearchParams(location.search).has("mock") && !("__TAURI_INTERNALS__" in window)) {
  await import("./dev/tauriMock");
}
import { gsap } from "gsap";
import {
  backgroundDir,
  coverUrl,
  fileUrl,
  getConfig,
  getSpotifyVolume,
  mediaNext,
  mediaPrevious,
  mediaSeek,
  mediaToggle,
  onAudioFrame,
  onConfigChanged,
  onConfigPreview,
  onIdle,
  onLyrics,
  onPause,
  onCoverChanged,
  onPlaybackState,
  onQueue,
  onResume,
  onTrackChanged,
  requestMediaSnapshot,
  requestPauseState,
  setSpotifyVolume,
  type Config,
  type ConfigPreview,
  type QueueItem,
} from "./ipc";
import { QUEUE_COUNT_DEFAULT } from "./scene/appearance";
import { AMBIENT_TIMING, AmbientBackground, type AmbientTrack } from "./scene/ambient";
import { BackgroundLayer } from "./scene/background";
import { AMBIENT_SCENE_ID, sceneById } from "./scenes/scenes";
import { SceneStage } from "./scenes/stage";
import { DEFAULT_MOTION, isMotionStyle } from "./scene/motionStyle";
import { applyLyricFont } from "./scene/fonts";
import { FALLBACK_PALETTE, paletteFromImage, rgbCss, type Palette } from "./scene/palette";
import { applyLayout, DEFAULT_CLOCK_RECT, DEFAULT_NICKNAME_RECT, resolveBoxes } from "./scene/layout";
import { ClockWidget } from "./scene/clock";
import { NicknameView } from "./scene/nickname";
import { LyricsView } from "./scene/lyrics";
import { setupDesktopPointer } from "./scene/desktopPointer";
import { NowPlaying } from "./scene/nowPlaying";
import { EdgeGlow } from "./scene/edgeGlow";
import { clampEdgeLight } from "./scene/edgeLightSettings";
import { QueuePanel } from "./scene/queuePanel";
import { followConfigLanguage, startLanguage } from "./language";
import { PlaybackClock } from "./state/playback";
import "./styles/ambient.css";
import "./styles/lyric-settings.css";

const bgRoot = document.getElementById("background")!;
const vinylBox = document.getElementById("vinyl")!;
const lyricsBox = document.getElementById("lyrics")!;
const clockBox = document.getElementById("clock")!;
const nicknameBox = document.getElementById("nickname")!;
const nowPlaying = new NowPlaying(vinylBox);
const queuePanel = new QueuePanel(vinylBox);
const edgeGlow = new EdgeGlow(document.getElementById("edge-glow") as HTMLCanvasElement);
const warn = (what: string) => (error: unknown) => console.warn(`${what} failed`, error);
nowPlaying.actions = {
  toggle: () => void mediaToggle().catch(warn("Play/pause")),
  next: () => void mediaNext().catch(warn("Next")),
  previous: () => void mediaPrevious().catch(warn("Previous")),
  seek: (ms) => void mediaSeek(ms).catch(warn("Seek")),
  volume: (level) => void setSpotifyVolume(level).catch(warn("Volume")),
  search: () => console.info("Search opens in a later step"),
  opened: (open) => {
    if (open) void getSpotifyVolume().then((level) => level !== null && nowPlaying.setVolume(level), warn("Volume read"));
  },
};
setupDesktopPointer(nowPlaying.element);
const clockWidget = new ClockWidget(clockBox);
const nickname = new NicknameView(nicknameBox);
const lyrics = new LyricsView(lyricsBox);
const bg = new BackgroundLayer(bgRoot);
const stage = new SceneStage(
  {
    root: document.getElementById("scene")!,
    vinyl: vinylBox,
    lyrics: lyricsBox,
    embers: document.getElementById("embers")!,
    atmosphere: document.getElementById("atmosphere")!,
    nickname: nicknameBox,
    clock: clockBox,
  },
  lyrics,
  (palette) => applyPalette(palette),
);
stage.onKick = (kick) => nickname.setKick(kick);
const clock = new PlaybackClock();
if (import.meta.env.DEV) {
  void import("./dev/frameMeter").then(({ FrameMeter }) => {
    const meter = new FrameMeter(document.body);
    meter.start();
    // The desktop icons cover the label, so the dev log gets it too.
    setInterval(() => console.warn(`[frame] ${meter.label.textContent}`), 10_000);
  });
}


let paused = false;
let frameId: number | null = null;
let configRevision = 0;
let ambient: AmbientBackground | undefined;
let ambientTrack: AmbientTrack | null = null;
let pendingAmbientIntro = false;
let ambientWasOn = false;
let queueItems: readonly QueueItem[] = [];
let queueEnabled = true;
let queueCount = QUEUE_COUNT_DEFAULT;
let queueCovers = true;
let committedConfig: Config | undefined;
let preview: ConfigPreview = {};

function renderQueue(): void {
  queuePanel.set(queueEnabled ? queueItems.slice(0, queueCount) : []);
}

function renderLyricsAppearance(cfg: Config): void {
  const motion = isMotionStyle(cfg.motion) ? cfg.motion : DEFAULT_MOTION;
  lyrics.setAppearance({
    ...cfg,
    lyricAppearance: { ...cfg.lyricAppearance, ...preview.lyricAppearance },
    focusAppearance: { ...cfg.focusAppearance, ...preview.focusAppearance },
    motionSpeed: { ...cfg.motionSpeed, ...preview.motionSpeed },
  }, motion);
}

function renderNickname(cfg: Config): void {
  if (!preview.nickname) {
    nickname.set(cfg.nickname);
    return;
  }
  const name = cfg.nickname ?? { text: "", font: null, style: "glow", colour: null, rect: DEFAULT_NICKNAME_RECT };
  nickname.set({ ...name, ...preview.nickname });
}

function renderQueueConfig(cfg: Config): void {
  const nextEnabled = cfg.queue ?? true;
  const nextCount = preview.queueCount ?? cfg.queueCount ?? QUEUE_COUNT_DEFAULT;
  const nextCovers = cfg.queueCovers ?? true;
  if (nextEnabled !== queueEnabled || nextCount !== queueCount) {
    queueEnabled = nextEnabled;
    queueCount = nextCount;
    renderQueue();
  }
  if (nextCovers !== queueCovers) {
    queueCovers = nextCovers;
    vinylBox.toggleAttribute("data-queue-no-covers", !queueCovers);
  }
}

function renderEdgeLight(cfg: Config): void {
  const saved = clampEdgeLight(cfg.edgeLight);
  edgeGlow.configure(preview.edgeLight ? clampEdgeLight({ ...saved, ...preview.edgeLight }) : saved);
}

function renderConfigPreview(next: ConfigPreview): void {
  const last = preview;
  preview = next;
  const cfg = committedConfig;
  if (!cfg) return;
  if (last.lyricAppearance || next.lyricAppearance || last.focusAppearance || next.focusAppearance
    || last.motionSpeed || next.motionSpeed) renderLyricsAppearance(cfg);
  if (last.ambientAppearance || next.ambientAppearance) ambient?.setAppearance({ ...cfg.ambientAppearance, ...next.ambientAppearance });
  if (last.nickname || next.nickname) renderNickname(cfg);
  if (last.queueCount !== undefined || next.queueCount !== undefined) renderQueueConfig(cfg);
  if (last.edgeLight || next.edgeLight) renderEdgeLight(cfg);
}

function setAmbientTrack(track: AmbientTrack | null, playIntro = false): void {
  ambientTrack = track;
  if (ambient) ambient.setTrack(track, playIntro);
  else pendingAmbientIntro = configRevision === 0 && playIntro;
}

function updateFrames(): void {
  if (clock.playing && !paused) {
    frameId ??= requestAnimationFrame(tick);
  } else if (frameId !== null) {
    cancelAnimationFrame(frameId);
    frameId = null;
  }
}

function tick(now: DOMHighResTimeStamp = performance.now()): void {
  frameId = null;
  const position = clock.displayAt(now);
  lyrics.tick(position);
  nowPlaying.setPosition(position);
  ambient?.setPosition(position);
  updateFrames();
}

let paletteRequest = 0;

function applyPalette(palette: Palette): void {
  const root = document.documentElement.style;
  root.setProperty("--accent", rgbCss(palette.accent));
  edgeGlow.setColour(palette.accent);
  root.setProperty("--deep", rgbCss(palette.deep));
}

/** Tint the whole scene with the cover's colours; stale requests are dropped. */
let paletteUrl: string | null | undefined;
let coverPalette = FALLBACK_PALETTE;
let tintedScene: typeof stage.active | undefined;

function useCoverPalette(palette: Palette): void {
  const scene = stage.active;
  tintedScene = scene;
  const coverAccent = palette.stage || !scene ? palette.accent : scene.palette.accent;
  lyricsBox.style.setProperty("--lyric-cover", rgbCss(coverAccent));
  stage.setSongColour(palette.stage);
  applyPalette(scene ? { ...scene.palette, accent: coverAccent } : palette);
}

function tintFromCover(url: string | null): void {
  if (url === paletteUrl) {
    if (stage.active !== tintedScene) useCoverPalette(coverPalette);
    return;
  }
  paletteUrl = url;
  coverPalette = FALLBACK_PALETTE;
  const request = ++paletteRequest;
  // A scene keeps its dark base, but the lyric glow follows the song. Grey covers
  // (stage === null) carry no real hue, so the scene's own accent stays.
  useCoverPalette(coverPalette);
  if (!url) return;
  paletteFromImage(url).then((palette) => {
    if (request === paletteRequest) {
      coverPalette = palette;
      useCoverPalette(palette);
    }
  }, (error: unknown) => {
    if (request === paletteRequest) paletteUrl = undefined;
    console.error("Could not read the cover colours", error);
  });
}

function setPlayingFlag(playing: boolean): void {
  document.body.toggleAttribute("data-playing", playing);
  edgeGlow.setPlaying(playing);
}

async function renderConfig(cfg: Config): Promise<void> {
  committedConfig = cfg;
  followConfigLanguage(cfg);
  const revision = ++configRevision;
  const scene = sceneById(cfg.scene);
  const ambientEnabled = cfg.scene === AMBIENT_SCENE_ID;
  stage.set(scene);
  lyricsBox.style.setProperty("--lyric-scene", rgbCss((scene?.palette ?? FALLBACK_PALETTE).accent));
  nowPlaying.element.hidden = false;
  // Picking the scene while a song plays shows the hero intro once; later config edits do not.
  const switchedOn = ambientEnabled && !ambientWasOn && revision > 1 && ambientTrack !== null;
  ambientWasOn = ambientEnabled;
  const ambientAppearance = { ...cfg.ambientAppearance, ...preview.ambientAppearance };
  if (ambientEnabled && !ambient) {
    ambient = new AmbientBackground(document.body);
    ambient.setAppearance(ambientAppearance);
    ambient.setEnabled(true);
    ambient.setTrack(ambientTrack, pendingAmbientIntro || switchedOn);
    ambient.setPosition(clock.displayAt(performance.now()));
  } else {
    ambient?.setAppearance(ambientAppearance);
    ambient?.setEnabled(ambientEnabled);
    if (ambient && switchedOn) {
      ambient.setTrack(ambientTrack, true);
      ambient.setPosition(clock.displayAt(performance.now()));
    }
  }
  pendingAmbientIntro = false;
  applyLayout(
    { ...resolveBoxes(cfg, scene), clock: cfg.clock?.rect ?? DEFAULT_CLOCK_RECT, nickname: cfg.nickname?.rect ?? DEFAULT_NICKNAME_RECT },
    { vinyl: vinylBox, lyrics: lyricsBox, clock: clockBox, nickname: nicknameBox },
  );
  renderLyricsAppearance(cfg);
  if (cfg.font !== appliedFont) {
    appliedFont = cfg.font;
    void applyLyricFont(cfg.font).then(() => lyrics.refit(), (error: unknown) =>
      console.error("Could not load the lyric font", error));
  }
  clockWidget.setEnabled(cfg.clock?.enabled ?? false);
  renderEdgeLight(cfg);
  edgeGlow.setEnabled(cfg.edgeGlow ?? true);
  renderNickname(cfg);
  renderQueueConfig(cfg);
  tintFromCover(currentCoverUrl);
  const background = ambientEnabled ? null : cfg.background;
  const media = background && {
    kind: background.kind,
    url: fileUrl(`${await getBackgroundPath()}/${background.file}`),
  };
  if (revision === configRevision) bg.set(media);
}

let backgroundPath: Promise<string> | undefined;
function getBackgroundPath(): Promise<string> {
  return backgroundPath ??= backgroundDir().catch((error: unknown) => {
    backgroundPath = undefined;
    throw error;
  });
}

function reportConfigError(error: unknown): void {
  console.error("Could not apply wallpaper configuration", error);
}

let currentCoverUrl: string | null = null;
let appliedFont: Config["font"];

function setCover(url: string | null): void {
  currentCoverUrl = url;
  tintFromCover(url);
  void nowPlaying.setCover(url).catch((error) => {
    console.error("Could not load the cover", error);
  });
}

let coverRequest: AbortController | undefined;
let startupTrack: AmbientTrack | null = null;

/** Reads the cover over IPC and hands it to the card, the tint and the ambient light. */
async function applyCover(path: string | null): Promise<void> {
  coverRequest?.abort();
  coverRequest = undefined;
  if (!path) return;
  const request = new AbortController();
  coverRequest = request;
  const url = await coverUrl(path, request.signal).catch((error: unknown) => {
    if (!request.signal.aborted) console.error("Could not read the cover", error);
    return null;
  });
  if (!url || request.signal.aborted) return;
  if (startupTrack) startupTrack = { ...startupTrack, coverUrl: url };
  if (ambientTrack) ambientTrack = { ...ambientTrack, coverUrl: url };
  ambient?.setCoverUrl(url);
  setCover(url);
}

async function start(): Promise<void> {
  let awaitingStartupPlayback = true;
  await Promise.all([
    onAudioFrame((frame) => {
      stage.audio(frame);
      edgeGlow.audio(frame);
    }),
    onConfigChanged((cfg) => { void renderConfig(cfg).catch(reportConfigError); }),
    onConfigPreview(renderConfigPreview),
    onTrackChanged((track) => {
      const { durationMs, coverPath, title, artist, album } = track;
      const next = { title, artist, durationMs, coverUrl: null };
      clock.setDuration(durationMs);
      nowPlaying.setTrack({ title, artist, album, durationMs });
      if (awaitingStartupPlayback) startupTrack = next;
      else setAmbientTrack(next, true);
      setCover(null);
      void applyCover(coverPath);
      stage.trackChanged();
      lyrics.setTitle(title);
      lyrics.setLines(null);
    }),
    onCoverChanged(({ coverPath }) => void applyCover(coverPath)),
    onQueue((state) => {
      queueItems = state.next;
      renderQueue();
    }),
    onLyrics(({ lines }) => {
      lyrics.setLines(lines);
      lyrics.jumpTo(clock.snapAt(performance.now()));
    }),
    onPlaybackState((state) => {
      const { seeked } = clock.update(state);
      const position = clock.displayAt(performance.now());
      awaitingStartupPlayback = false;
      if (startupTrack) {
        // The initial snapshot reports the current track before its position.
        setAmbientTrack(startupTrack, position < AMBIENT_TIMING.widgetIn * 1000);
        startupTrack = null;
      }
      nowPlaying.setPlaying(state.playing);
      nowPlaying.setPosition(position);
      ambient?.setPosition(position);
      setPlayingFlag(state.playing);
      if (seeked) lyrics.jumpTo(position);
      updateFrames();
    }),
    onIdle(() => {
      void applyCover(null);
      awaitingStartupPlayback = false;
      startupTrack = null;
      clock.update({ playing: false, positionMs: 0, updatedAtMs: Date.now() });
      updateFrames();
      setAmbientTrack(null);
      setCover(null);
      nowPlaying.clear();
      queueItems = [];
      queuePanel.clear();
      setPlayingFlag(false);
      lyrics.setLines(null);
    }),
    onPause(() => {
      paused = true;
      edgeGlow.setPaused(true);
      document.body.classList.add("is-paused");
      stage.pause();
      updateFrames();
      lyrics.pause();
      bg.pause();
      gsap.globalTimeline.pause();
    }),
    onResume(() => {
      paused = false;
      edgeGlow.setPaused(false);
      document.body.classList.remove("is-paused");
      stage.resume();
      gsap.globalTimeline.resume();
      lyrics.resume();
      bg.resume();
      clockWidget.refresh();
      lyrics.jumpTo(clock.snapAt(performance.now()));
      updateFrames();
    }),
  ]);

  const initialConfig = getConfig().then(async (cfg) => {
    await startLanguage(cfg, false).catch((error) => console.warn("Could not set the UI language", error));
    if (configRevision === 0) return renderConfig(cfg);
  }).catch(reportConfigError);
  await Promise.all([initialConfig, requestMediaSnapshot(), requestPauseState()]);
}

void start().catch((error) => console.error("Could not start the wallpaper scene", error));
