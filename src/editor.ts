// Dev only: run this page in a plain browser tab with a stand-in Tauri bridge.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) await import("./dev/tauriMock");
import {
  backgroundDir,
  closeEditor,
  fileUrl,
  getConfig,
  onEditorOpen,
  pickBackground,
  resetLayout,
  saveLayout,
  type Config,
  type Rect,
} from "./ipc";
import { BackgroundLayer } from "./scene/background";
import { ClockWidget } from "./scene/clock";
import { applyLayout, clampRect, DEFAULT_CLOCK_RECT, DEFAULT_NICKNAME_RECT, resolveBoxes } from "./scene/layout";
import "@fontsource-variable/big-shoulders-display";
import { NicknameView } from "./scene/nickname";
import { onLangChange, t, type Key } from "./i18n";
import { startLanguage } from "./language";
import { sceneById, type SceneDef } from "./scenes/scenes";

type BoxName = "vinyl" | "lyrics" | "clock" | "nickname";
type Layout = Record<BoxName, Rect>;

const MIN = 0.03;
const bg = new BackgroundLayer(document.getElementById("background")!);
const sceneBackdrop = document.getElementById("scene-backdrop") as HTMLImageElement;
const sceneFigure = document.getElementById("scene-figure") as HTMLImageElement;
const sceneName = document.getElementById("scene-name")!;
const boxes: Record<BoxName, HTMLElement> = {
  vinyl: document.getElementById("vinyl")!,
  lyrics: document.getElementById("lyrics")!,
  clock: document.getElementById("clock")!,
  nickname: document.getElementById("nickname")!,
};
const clockPreview = new ClockWidget(boxes.clock.querySelector<HTMLElement>(".widget-preview")!);
const nicknamePreview = new NicknameView(boxes.nickname.querySelector<HTMLElement>(".widget-preview")!);

let config: Config | null = null;
let scene: SceneDef | null = null;
let layout: Layout | null = null;

const aspect = () => innerWidth / innerHeight;

function constrain(name: BoxName, r: Rect): Rect {
  return clampRect(r, { min: MIN, square: name === "vinyl", aspect: aspect() });
}

function render(): void {
  if (layout) applyLayout(layout, boxes);
}

/** The editor shows what the wallpaper shows: the scene's own picture, or the user's background. */
async function renderBackground(cfg: Config): Promise<void> {
  const live = scene?.live;
  document.body.toggleAttribute("data-scene", live !== undefined);
  if (live) {
    sceneBackdrop.src = live.backdrop;
    sceneFigure.src = live.figure;
    const { x, y, h } = live.figureRect;
    Object.assign(sceneFigure.style, { left: `${x * 100}%`, top: `${y * 100}%`, height: `${h * 100}%` });
    bg.set(null);
    return;
  }
  const b = cfg.background;
  bg.set(b && { kind: b.kind, url: fileUrl(`${await backgroundDir()}/${b.file}`) });
}

function useConfig(cfg: Config): void {
  config = cfg;
  scene = sceneById(cfg.scene);
  layout = {
    ...resolveBoxes(cfg, scene),
    clock: cfg.clock?.rect ?? DEFAULT_CLOCK_RECT,
    nickname: cfg.nickname?.rect ?? DEFAULT_NICKNAME_RECT,
  };
  renderSceneName();
  // Widgets that are switched off stay out of the way.
  const clockOn = cfg.clock?.enabled ?? false;
  boxes.clock.hidden = !clockOn;
  clockPreview.setEnabled(clockOn);
  const name = cfg.nickname?.text.trim() ?? "";
  boxes.nickname.hidden = name === "";
  nicknamePreview.set(cfg.nickname);
  render();
}

/** The scene being edited, named in the UI language. */
function renderSceneName(): void {
  sceneName.textContent = scene ? t(`sceneName.${scene.id}` as Key) : t("editor.plain");
  document.title = t("editor.title");
}

let languageStarted = false;
async function load(): Promise<void> {
  const cfg = await getConfig();
  if (!languageStarted) {
    languageStarted = true;
    onLangChange(renderSceneName);
    await startLanguage(cfg).catch((error) => console.warn("Could not set the UI language", error));
  }
  useConfig(cfg);
  await renderBackground(cfg);
  boxes.vinyl.focus({ preventScroll: true });
}

// Pointer drag: move from the body of a box, resize from its corner handle.
for (const name of Object.keys(boxes) as BoxName[]) {
  const box = boxes[name];
  box.addEventListener("pointerdown", (down) => {
    if (!layout || down.button !== 0) return;
    down.preventDefault();
    const resizing = (down.target as HTMLElement).closest("[data-handle]") !== null;
    const start = { ...layout[name] };
    box.setPointerCapture(down.pointerId);
    box.classList.add("is-dragging");
    box.focus({ preventScroll: true });

    const move = (e: PointerEvent) => {
      if (!layout) return;
      const dx = (e.clientX - down.clientX) / innerWidth;
      const dy = (e.clientY - down.clientY) / innerHeight;
      const next = resizing
        ? { ...start, w: start.w + dx, h: start.h + dy }
        : { ...start, x: start.x + dx, y: start.y + dy };
      layout[name] = constrain(name, next);
      render();
    };
    const end = () => {
      box.classList.remove("is-dragging");
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerup", end);
      box.removeEventListener("pointercancel", end);
    };
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
  });

  // Keyboard: arrows move, Alt+arrows resize; Shift takes bigger steps.
  box.addEventListener("keydown", (e) => {
    if (!layout) return;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    const step = e.shiftKey ? 0.05 : 0.01;
    const r = layout[name];
    const next = e.altKey
      ? { ...r, w: r.w + d[0] * step, h: r.h + d[1] * step }
      : { ...r, x: r.x + d[0] * step, y: r.y + d[1] * step };
    layout[name] = constrain(name, next);
    render();
  });
}

// Toolbar: roving focus with arrow keys.
const toolbar = document.querySelector<HTMLElement>(".edit-toolbar")!;
toolbar.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const buttons = [...toolbar.querySelectorAll("button")];
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
  buttons.at((i + (e.key === "ArrowRight" ? 1 : -1)) % buttons.length)?.focus();
  e.preventDefault();
});

document.getElementById("pick-bg")!.addEventListener("click", async () => {
  const next = await pickBackground();
  if (next && config) {
    // The background is saved immediately; the unsaved boxes stay where they are.
    config = next;
    await renderBackground(next);
  }
});

document.getElementById("reset")!.addEventListener("click", async () => {
  const cfg = await resetLayout(scene?.id ?? null);
  // Only the card and lyrics go back; the widgets keep their unsaved spots.
  const widgets = layout && { clock: layout.clock, nickname: layout.nickname };
  useConfig(cfg);
  if (layout && widgets) Object.assign(layout, widgets);
  render();
});

document.getElementById("save")!.addEventListener("click", async () => {
  if (layout) await saveLayout({ scene: scene?.id ?? null, ...layout });
  await closeEditor();
});

const cancel = () => void closeEditor();
document.getElementById("cancel")!.addEventListener("click", cancel);
addEventListener("keydown", (e) => {
  if (e.key === "Escape") cancel();
});

// Recompute square boxes if the screen shape changes while editing.
addEventListener("resize", () => {
  if (!layout) return;
  layout.vinyl = constrain("vinyl", layout.vinyl);
  render();
});

void onEditorOpen(() => void load());
void load();
