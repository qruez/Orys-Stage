import { gsap } from "gsap";
import {
  backgroundDir,
  fileUrl,
  getConfig,
  getSpotifyVolume,
  mediaNext,
  mediaPrevious,
  mediaSeek,
  mediaToggle,
  onAudioFrame,
  onConfigChanged,
  onIdle,
  onLyrics,
  onPause,
  onPlaybackState,
  onResume,
  onTrackChanged,
  requestMediaSnapshot,
  requestPauseState,
  setSpotifyVolume,
  type Config,
} from "./ipc";
import { BackgroundLayer } from "./scene/background";
import { sceneById } from "./scenes/scenes";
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
import { followConfigLanguage, startLanguage } from "./language";
import { PlaybackClock } from "./state/playback";

const bgRoot = document.getElementById("background")!;
const vinylBox = document.getElementById("vinyl")!;
const lyricsBox = document.getElementById("lyrics")!;
const clockBox = document.getElementById("clock")!;
const nicknameBox = document.getElementById("nickname")!;
const nowPlaying = new NowPlaying(vinylBox);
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

function updateFrames(): void {
  if (clock.playing && !paused) {
    frameId ??= requestAnimationFrame(tick);
  } else if (frameId !== null) {
    cancelAnimationFrame(frameId);
    frameId = null;
  }
}

function tick(): void {
  frameId = null;
  const position = clock.positionAt(Date.now());
  lyrics.tick(position);
  nowPlaying.setPosition(position);
  updateFrames();
}

let paletteRequest = 0;

function applyPalette(palette: Palette): void {
  const root = document.documentElement.style;
  root.setProperty("--accent", rgbCss(palette.accent));
  root.setProperty("--deep", rgbCss(palette.deep));
}

/** Tint the whole scene with the cover's colours; stale requests are dropped. */
function tintFromCover(url: string | null): void {
  const request = ++paletteRequest;
  // A scene keeps its dark base, but the lyric glow follows the song. Grey covers
  // (stage === null) carry no real hue, so the scene's own accent stays.
  const use = (palette: Palette) => {
    stage.setSongColour(palette.stage);
    const scene = stage.active;
    if (!scene) applyPalette(palette);
    else applyPalette({ ...scene.palette, accent: palette.stage ? palette.accent : scene.palette.accent });
  };
  if (!url) {
    use(FALLBACK_PALETTE);
    return;
  }
  paletteFromImage(url).then((palette) => {
    if (request === paletteRequest) use(palette);
  }, (error: unknown) => console.error("Could not read the cover colours", error));
}

function setPlayingFlag(playing: boolean): void {
  document.body.toggleAttribute("data-playing", playing);
}

async function renderConfig(cfg: Config): Promise<void> {
  followConfigLanguage(cfg);
  const revision = ++configRevision;
  const scene = sceneById(cfg.scene);
  lyrics.setMotion(isMotionStyle(cfg.motion) ? cfg.motion : DEFAULT_MOTION);
  void applyLyricFont(cfg.font).catch((error: unknown) => console.error("Could not load the lyric font", error));
  stage.set(scene);
  applyLayout(
    { ...resolveBoxes(cfg, scene), clock: cfg.clock?.rect ?? DEFAULT_CLOCK_RECT, nickname: cfg.nickname?.rect ?? DEFAULT_NICKNAME_RECT },
    { vinyl: vinylBox, lyrics: lyricsBox, clock: clockBox, nickname: nicknameBox },
  );
  clockWidget.setEnabled(cfg.clock?.enabled ?? false);
  nickname.set(cfg.nickname);
  tintFromCover(currentCoverUrl);
  const { background } = cfg;
  const media = background && {
    kind: background.kind,
    url: fileUrl(`${await backgroundDir()}/${background.file}`),
  };
  if (revision === configRevision) bg.set(media);
}

function reportConfigError(error: unknown): void {
  console.error("Could not apply wallpaper configuration", error);
}

let currentCoverUrl: string | null = null;

function setCover(path: string | null): void {
  const url = path ? fileUrl(path) : null;
  currentCoverUrl = url;
  tintFromCover(url);
  void nowPlaying.setCover(url).catch((error) => {
    console.error("Could not load the cover", error);
  });
}

async function start(): Promise<void> {
  await Promise.all([
    onAudioFrame((frame) => stage.audio(frame)),
    onConfigChanged((cfg) => { void renderConfig(cfg).catch(reportConfigError); }),
    onTrackChanged(({ durationMs: duration, coverPath, title, artist, album }) => {
      clock.setDuration(duration);
      nowPlaying.setTrack({ title, artist, album, durationMs: duration });
      setCover(coverPath);
      stage.trackChanged();
      lyrics.setTitle(title);
      lyrics.setLines(null);
    }),
    onLyrics(({ lines }) => {
      lyrics.setLines(lines);
      lyrics.jumpTo(clock.positionAt(Date.now()));
    }),
    onPlaybackState((state) => {
      const { seeked } = clock.update(state);
      nowPlaying.setPlaying(state.playing);
      nowPlaying.setPosition(clock.positionAt(Date.now()));
      setPlayingFlag(state.playing);
      if (seeked) lyrics.jumpTo(clock.positionAt(Date.now()));
      updateFrames();
    }),
    onIdle(() => {
      clock.update({ playing: false, positionMs: 0, updatedAtMs: Date.now() });
      updateFrames();
      setCover(null);
      nowPlaying.clear();
      setPlayingFlag(false);
      lyrics.setLines(null);
    }),
    onPause(() => {
      paused = true;
      document.body.classList.add("is-paused");
      stage.pause();
      updateFrames();
      lyrics.pause();
      bg.pause();
      gsap.globalTimeline.pause();
    }),
    onResume(() => {
      paused = false;
      document.body.classList.remove("is-paused");
      stage.resume();
      gsap.globalTimeline.resume();
      lyrics.resume();
      bg.resume();
      clockWidget.refresh();
      lyrics.jumpTo(clock.positionAt(Date.now()));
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
