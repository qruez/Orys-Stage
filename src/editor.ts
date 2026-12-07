// Dev only: run this page in a plain browser tab with a stand-in Tauri bridge.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) await import("./dev/tauriMock");

import { backgroundDir, closeEditor, fileUrl, getConfig, onConfigChanged, onEditorOpen, pickBackground,
  resetLayout, saveLayout, setSetting, type Config, type LyricLine, type Rect } from "./ipc";
import { boundRect, GRIPS, moveRect, resizeRect, resizeWithSnap, toFractions, toPixels, UndoHistory,
  type Grip, type Point, type Size } from "./editorGeometry";
import { editorText } from "./editorStrings";
import { onLangChange, t, type Key } from "./i18n";
import { followConfigLanguage, startLanguage } from "./language";
import { BackgroundLayer } from "./scene/background";
import { ClockWidget } from "./scene/clock";
import { applyLyricFont } from "./scene/fonts";
import { applyLayout, DEFAULT_CLOCK_RECT, DEFAULT_NICKNAME_RECT, DEFAULT_PLAIN_BOXES, resolveBoxes } from "./scene/layout";
import { LYRIC_FIT } from "./scene/lyricFit";
import { LyricsView } from "./scene/lyrics";
import { DEFAULT_MOTION, isMotionStyle, MOTION_STYLES } from "./scene/motionStyle";
import { NicknameView } from "./scene/nickname";
import { rgbCss, FALLBACK_PALETTE } from "./scene/palette";
import { sceneById, type SceneDef } from "./scenes/scenes";
import "@fontsource-variable/big-shoulders-display";

const BOX_NAMES = ["vinyl", "lyrics", "clock", "nickname"] as const;
type BoxName = typeof BOX_NAMES[number];
type Layout = Record<BoxName, Rect>;
type Draft = { boxes: Layout; scale: number; reset: boolean };
const MIN_SIZE = 24;
const rectFields = ["x", "y", "w", "h"] as const;
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => byId<HTMLInputElement>(id);
const button = (id: string) => byId<HTMLButtonElement>(id);
const bound = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const stage = byId("edit-stage");
const frame = document.querySelector<HTMLElement>(".edit-stage-frame")!;
const bg = new BackgroundLayer(byId("background"));
const sceneBackdrop = byId<HTMLImageElement>("scene-backdrop");
const sceneFigure = byId<HTMLImageElement>("scene-figure");
const boxes = { vinyl: byId("vinyl"), lyrics: byId("lyrics"), clock: byId("clock"), nickname: byId("nickname") };
const clockPreview = new ClockWidget(boxes.clock.querySelector<HTMLElement>(".widget-preview")!);
const nicknamePreview = new NicknameView(boxes.nickname.querySelector<HTMLElement>(".widget-preview")!);
const previewElement = boxes.lyrics.querySelector<HTMLElement>(".lyrics-sample")!;
const preview = new LyricsView(previewElement);
const units = byId<HTMLSelectElement>("geometry-unit");
const aspectLock = input("aspect-lock");
const motionSelect = byId<HTMLSelectElement>("preview-motion");
const sample = byId<HTMLTextAreaElement>("sample-text");
const textScale = input("text-scale");
const gridStep = input("grid-step");
const safeInset = input("safe-inset");
const fields = [...document.querySelectorAll<HTMLInputElement>("[data-rect]")];
const boxButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-box]")];
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

let config: Config | undefined;
let scene: SceneDef | null = null;
let draft: Draft | undefined;
let savedScale = 1;
let selected: BoxName = "vinyl";
let view: Size = { w: innerWidth, h: innerHeight };
let zoom = 1;
const locked = new Set<BoxName>(["vinyl"]);
let busy = false;
let previewFrame = 0;
let sampleDefault = "";

const sameRect = (a: Rect, b: Rect) => rectFields.every((key) => Math.abs(a[key] - b[key]) < 1e-8);
const history = new UndoHistory<Draft>((a, b) =>
  a.scale === b.scale && a.reset === b.reset && BOX_NAMES.every((name) => sameRect(a.boxes[name], b.boxes[name])));

function afterEdit(next: Draft, before = draft): void {
  if (!before) return;
  history.record(before, next);
  useDraft(next);
}

function useDraft(next: Draft): void {
  const scaleChanged = draft?.scale !== next.scale;
  draft = { ...next, boxes: visibleDraft(next.boxes) };
  render();
  if (scaleChanged) updatePreviewAppearance();
}

function select(name: BoxName): void {
  selected = name;
  render();
}

function sizeCanvas(): void {
  const next = { w: Math.max(1, innerWidth), h: Math.max(1, innerHeight) };
  const resized = next.w !== view.w || next.h !== view.h;
  if (resized) endGesture(false);
  view = next;
  if (resized && draft) draft = { ...draft, boxes: visibleDraft(draft.boxes) };
  zoom = Math.max(0.01, Math.min((frame.clientWidth - 72) / view.w, (frame.clientHeight - 72) / view.h, 1));
  Object.assign(stage.style, { width: `${view.w}px`, height: `${view.h}px` });
  stage.style.setProperty("--view-scale", String(zoom));
  byId("stage-size").textContent = `${view.w} × ${view.h} px`;
}

function render(): void {
  if (!draft) return;
  applyLayout(draft.boxes, boxes);
  for (const name of BOX_NAMES) boxes[name].classList.toggle("is-selected", name === selected);
  for (const b of boxButtons) b.setAttribute("aria-pressed", String(b.dataset.box === selected));
  aspectLock.checked = locked.has(selected);
  byId("lyric-inspector").hidden = selected !== "lyrics";
  button("undo").disabled = busy || !!gesture || !history.canUndo;
  button("redo").disabled = busy || !!gesture || !history.canRedo;
  const px = units.value === "px";
  const rect = px ? toPixels(draft.boxes[selected], view) : draft.boxes[selected];
  for (const field of fields) {
    const key = field.dataset.rect as keyof Rect;
    if (field === document.activeElement) continue;
    field.value = String(Number((rect[key] * (px ? 1 : 100)).toFixed(px ? 3 : 4)));
  }
  if (textScale !== document.activeElement) textScale.value = String(Math.round(draft.scale * 100));
}

function renderLocales(): void {
  for (const node of document.querySelectorAll<HTMLElement>("[data-editor-text], [data-editor-label]")) {
    const key = (node.dataset.editorText ?? node.dataset.editorLabel) as Parameters<typeof editorText>[0];
    if (node.dataset.editorLabel) node.setAttribute("aria-label", editorText(key));
    else node.textContent = editorText(key);
  }
  byId("scene-name").textContent = scene ? t(`sceneName.${scene.id}` as Key) : t("editor.plain");
  document.title = t("editor.title");
  for (const option of motionSelect.options) {
    if (isMotionStyle(option.value)) option.textContent = t(`motion.${option.value}`);
  }
  const newDefault = editorText("sampleText");
  if (!sample.value || sample.value === sampleDefault) sample.value = newDefault;
  sampleDefault = newDefault;
  if (draft) renderSample();
}

function reportFit(): void {
  const status = byId("fit-status");
  const { size, readable } = preview.fontFit;
  status.toggleAttribute("data-tight", size > 0 && !readable);
  const style = isMotionStyle(motionSelect.value) ? motionSelect.value : DEFAULT_MOTION;
  status.textContent = size <= 0 ? "" : readable
    ? `${Math.round(size)} px · ${editorText("minimum")} ${LYRIC_FIT[style].min} px` : editorText("tight");
}

function updatePreviewAppearance(): void {
  if (!config || !draft || !isMotionStyle(motionSelect.value)) return;
  preview.setAppearance({ ...config, lyricAppearance: { ...config.lyricAppearance, scale: draft.scale } }, motionSelect.value);
  reportFit();
}

function sampleLine(text: string, start: number): LyricLine {
  const words = text.trim().split(/\s+/u);
  return { text, start_ms: start, end_ms: start + words.length * 320,
    words: words.map((word, i) => ({ text: word, start_ms: start + i * 320 })) };
}

function renderSample(play = false): void {
  cancelAnimationFrame(previewFrame);
  updatePreviewAppearance();
  const line = sampleLine(sample.value.trim() || sampleDefault, 0);
  const next = sampleLine(editorText("nextSample"), line.end_ms + 240);
  preview.setLines([line, next]);
  if (!play || reduceMotion.matches) {
    const position = motionSelect.value === "drift" || motionSelect.value === "metro" || motionSelect.value === "reel"
      ? Math.floor((line.words.length - 1) / 2) * 320 + 160 : line.end_ms - 30;
    preview.jumpTo(position);
    return;
  }
  const start = performance.now();
  const tick = (now: number) => {
    const elapsed = now - start;
    preview.tick(elapsed);
    if (elapsed < next.end_ms) previewFrame = requestAnimationFrame(tick);
  };
  previewFrame = requestAnimationFrame(tick);
}

let backgroundRevision = 0;
async function renderBackground(cfg: Config): Promise<void> {
  const revision = ++backgroundRevision;
  const live = scene?.live;
  document.body.toggleAttribute("data-scene", !!live);
  if (live) {
    sceneBackdrop.src = live.backdrop;
    sceneFigure.src = live.figure;
    const { x, y, h } = live.figureRect;
    Object.assign(sceneFigure.style, { left: `${x * 100}%`, top: `${y * 100}%`, height: `${h * 100}%` });
    bg.set(null);
    return;
  }
  const b = cfg.background;
  const media = b && { kind: b.kind, url: fileUrl(`${await backgroundDir()}/${b.file}`) };
  if (revision === backgroundRevision) bg.set(media);
}

function visibleDraft(layout: Layout): Layout {
  const constrain = (name: BoxName) => toFractions(boundRect(toPixels(layout[name], view), view, MIN_SIZE), view);
  return { vinyl: constrain("vinyl"), lyrics: constrain("lyrics"), clock: constrain("clock"), nickname: constrain("nickname") };
}

let font: Config["font"];
function updateConfig(cfg: Config): void {
  const previous = config;
  config = cfg;
  const previousMotion = isMotionStyle(previous?.motion) ? previous.motion : DEFAULT_MOTION;
  if (!previous || motionSelect.value === previousMotion) {
    motionSelect.value = isMotionStyle(cfg.motion) ? cfg.motion : DEFAULT_MOTION;
  }
  const scale = cfg.lyricAppearance?.scale ?? 1;
  if (draft && scale !== savedScale) {
    const baseline = savedScale;
    const rebaseScale = (entry: Draft) => entry.scale === baseline ? { ...entry, scale } : entry;
    savedScale = scale;
    history.rebase(rebaseScale);
    if (gesture) gesture.before = rebaseScale(gesture.before);
    if (draft.scale === baseline) useDraft(rebaseScale(draft));
  }
  if (font !== cfg.font) {
    font = cfg.font;
    void applyLyricFont(font, previewElement).then(() => preview.refit(), console.warn);
  }
  clockPreview.setEnabled(true);
  nicknamePreview.set(cfg.nickname?.text.trim() ? cfg.nickname : {
    text: t("editor.nick"), font: cfg.nickname?.font ?? null, style: cfg.nickname?.style ?? "glow",
    colour: cfg.nickname?.colour ?? null, rect: cfg.nickname?.rect ?? DEFAULT_NICKNAME_RECT,
  });
  updatePreviewAppearance();
  if (draft) render();
}

async function load(): Promise<void> {
  const cfg = await getConfig();
  await startLanguage(cfg, false);
  scene = sceneById(cfg.scene);
  preview.setEditMode(scene?.editLyrics ?? false);
  previewElement.style.setProperty("--lyric-scene", rgbCss((scene?.palette ?? FALLBACK_PALETTE).accent));
  savedScale = cfg.lyricAppearance?.scale ?? 1;
  draft = { boxes: visibleDraft({ ...resolveBoxes(cfg, scene),
    clock: cfg.clock?.rect ?? DEFAULT_CLOCK_RECT, nickname: cfg.nickname?.rect ?? DEFAULT_NICKNAME_RECT }),
    scale: savedScale, reset: false };
  updateConfig(cfg);
  renderLocales();
  await renderBackground(cfg);
  boxes[selected].focus({ preventScroll: true });
}

function replaceRect(name: BoxName, rect: Rect, initial: Draft): Draft {
  const fractional = toFractions(rect, view);
  if (sameRect(initial.boxes[name], fractional)) return initial;
  return { ...initial, reset: initial.reset && name !== "vinyl" && name !== "lyrics",
    boxes: { ...initial.boxes, [name]: fractional } };
}

interface Gesture {
  pointer: number;
  box: BoxName;
  grip?: Grip;
  point: Point;
  rect: Rect;
  before: Draft;
  last?: PointerEvent;
}
let gesture: Gesture | undefined;

function clearGuides(guides: Partial<Point> = {}): void {
  for (const axis of ["x", "y"] as const) {
    const guide = byId(`guide-${axis}`);
    const at = guides[axis];
    guide.hidden = at === undefined;
    if (at !== undefined) guide.style[axis === "x" ? "left" : "top"] = `${at}px`;
  }
}

const gridSize = () => bound(gridStep.valueAsNumber || 24, 4, 256);
const overscan = () => bound(safeInset.valueAsNumber || 0, 0, 20) / 100;
function updateOverlays(): void {
  byId("edit-grid").hidden = !input("grid").checked;
  byId("safe-area").hidden = !input("safe").checked;
  stage.style.setProperty("--grid-step", `${gridSize()}px`);
  const inset = overscan();
  stage.style.setProperty("--safe-inset", `${inset * 100}%`);
  stage.style.setProperty("--safe-inset-x", `${view.w * inset}px`);
  stage.style.setProperty("--safe-inset-y", `${view.h * inset}px`);
}

function dragTo(event: PointerEvent, modifiers: { shiftKey: boolean; altKey: boolean } = event): void {
  const g = gesture;
  if (!g || g.pointer !== event.pointerId) return;
  g.last = event;
  const dx = event.clientX - g.point.x;
  const dy = event.clientY - g.point.y;
  if (Math.hypot(dx, dy) < 2 && !boxes[g.box].classList.contains("is-moving")) return;
  boxes[g.box].classList.add("is-moving");
  const delta = { x: dx / zoom, y: dy / zoom };
  // Snap in screen space so its grab distance stays constant at every preview zoom.
  const targets = input("snap").checked
    ? BOX_NAMES.filter((name) => name !== g.box).map((name) => toPixels(g.before.boxes[name], view)) : [];
  const snapping = input("snap").checked || input("grid").checked ? {
    targets, grid: input("grid").checked ? gridSize() : 0, threshold: 7 / zoom, screen: input("snap").checked,
  } : undefined;
  const { rect, guides } = g.grip ? resizeWithSnap(g.rect, g.grip, delta, view,
    { min: MIN_SIZE, center: modifiers.altKey, lock: modifiers.shiftKey || locked.has(g.box) }, snapping)
    : moveRect(g.rect, delta, view, MIN_SIZE, snapping);
  draft = replaceRect(g.box, rect, g.before);
  render();
  clearGuides(guides);
}

function endGesture(commit: boolean): void {
  if (!gesture) return;
  const { before, box, pointer } = gesture;
  gesture = undefined;
  boxes[box].classList.remove("is-moving");
  if (boxes[box].hasPointerCapture(pointer)) boxes[box].releasePointerCapture(pointer);
  clearGuides();
  if (commit && draft) afterEdit(draft, before);
  else useDraft(before);
}

const arrows: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};
for (const name of BOX_NAMES) {
  const box = boxes[name];
  const handles = document.createElement("div");
  handles.className = "edit-grips";
  handles.setAttribute("aria-hidden", "true");
  for (const grip of GRIPS) {
    const handle = document.createElement("span");
    handle.className = "edit-handle";
    handle.dataset.grip = grip;
    handles.append(handle);
  }
  box.append(handles);
  box.addEventListener("focus", () => select(name));
  box.addEventListener("pointerdown", (event) => {
    if (!draft || busy || gesture || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    box.focus({ preventScroll: true });
    select(name);
    const grip = (event.target as HTMLElement).closest<HTMLElement>("[data-grip]")?.dataset.grip as Grip | undefined;
    gesture = { pointer: event.pointerId, box: name, grip, point: { x: event.clientX, y: event.clientY },
      rect: boundRect(toPixels(draft.boxes[name], view), view, MIN_SIZE), before: draft };
    box.setPointerCapture(event.pointerId);
  });
  box.addEventListener("pointermove", (event) => dragTo(event));
  box.addEventListener("pointerup", (event) => {
    if (gesture?.pointer !== event.pointerId) return;
    dragTo(event);
    endGesture(true);
  });
  for (const type of ["pointercancel", "lostpointercapture"] as const) box.addEventListener(type, (event) => {
    if (gesture?.pointer === event.pointerId) endGesture(false);
  });
  box.addEventListener("keydown", (event) => {
    const direction = arrows[event.key];
    if (!draft || busy || gesture || !direction || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    const delta = { x: direction.x * step, y: direction.y * step };
    const start = boundRect(toPixels(draft.boxes[name], view), view, MIN_SIZE);
    const rect = event.altKey
      ? resizeRect(start, direction.x ? "e" : "s", delta, view, { min: MIN_SIZE, center: true, lock: locked.has(name) })
      : moveRect(start, delta, view, MIN_SIZE).rect;
    afterEdit(replaceRect(name, rect, draft));
  });
}

for (const b of boxButtons) b.addEventListener("click", () => {
  endGesture(false);
  boxes[b.dataset.box as BoxName].focus({ preventScroll: true });
});
units.addEventListener("change", render);
aspectLock.addEventListener("change", () => {
  if (aspectLock.checked) locked.add(selected);
  else locked.delete(selected);
});

for (const field of fields) {
  field.addEventListener("change", () => {
    if (!draft || busy || !Number.isFinite(field.valueAsNumber)) return;
    const key = field.dataset.rect as keyof Rect;
    const start = boundRect(toPixels(draft.boxes[selected], view), view, MIN_SIZE);
    const axis = key === "x" || key === "w" ? "x" : "y";
    const value = units.value === "px" ? field.valueAsNumber : field.valueAsNumber / 100 * view[axis === "x" ? "w" : "h"];
    const rect = key === "w" || key === "h"
      ? resizeRect(start, key === "w" ? "e" : "s", { x: value - start.w, y: value - start.h }, view,
        { min: MIN_SIZE, lock: locked.has(selected), drive: axis })
      : boundRect({ ...start, [key]: value }, view, MIN_SIZE);
    afterEdit(replaceRect(selected, rect, draft));
  });
  field.addEventListener("blur", render);
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter") field.blur();
  });
}

textScale.addEventListener("change", () => {
  if (draft && Number.isFinite(textScale.valueAsNumber)) {
    afterEdit({ ...draft, scale: bound(textScale.valueAsNumber, 60, 160) / 100 });
  }
});
textScale.addEventListener("blur", render);
textScale.addEventListener("keydown", (event) => {
  if (event.key === "Enter") textScale.blur();
});
for (const style of MOTION_STYLES) {
  motionSelect.add(new Option(style[0].toUpperCase() + style.slice(1), style));
}
motionSelect.addEventListener("change", () => renderSample());
sample.addEventListener("input", () => renderSample());
button("play-preview").addEventListener("click", () => renderSample(true));
preview.onFit = reportFit;

for (const id of ["grid", "grid-step", "safe", "safe-inset"]) byId(id).addEventListener("input", updateOverlays);
reduceMotion.addEventListener("change", () => {
  if (reduceMotion.matches) bg.pause();
  else bg.resume();
  if (draft) renderSample();
});
if (reduceMotion.matches) bg.pause();

function stepHistory(redo: boolean): void {
  if (busy || gesture || !draft) return;
  const next = redo ? history.redo(draft) : history.undo(draft);
  if (next) useDraft(next);
}
button("undo").addEventListener("click", () => stepHistory(false));
button("redo").addEventListener("click", () => stepHistory(true));
button("reset").addEventListener("click", () => {
  if (draft && !busy) afterEdit({ ...draft, reset: true,
    boxes: visibleDraft({ ...draft.boxes, ...(scene?.layout ?? DEFAULT_PLAIN_BOXES) }) });
});

function failed(error: unknown): void {
  byId("edit-status").textContent = editorText("failed");
  console.error(error);
}
button("pick-bg").addEventListener("click", () => {
  void pickBackground().then((next) => {
    if (next) return renderBackground(next);
  }).catch(failed);
});
button("save").addEventListener("click", async () => {
  if (!draft || busy) return;
  endGesture(true);
  busy = true;
  button("save").disabled = true;
  render();
  const saving = draft;
  try {
    const sceneId = scene?.id ?? null;
    const widgetsChanged = !sameRect(saving.boxes.clock, config?.clock?.rect ?? DEFAULT_CLOCK_RECT)
      || !sameRect(saving.boxes.nickname, config?.nickname?.rect ?? DEFAULT_NICKNAME_RECT);
    if (!saving.reset || widgetsChanged) await saveLayout({ scene: sceneId, ...saving.boxes });
    if (saving.reset) await resetLayout(sceneId);
    if (saving.scale !== savedScale) {
      await setSetting({ key: "lyricScale", value: saving.scale });
      savedScale = saving.scale;
    }
    await closeEditor();
  } catch (error) {
    failed(error);
  } finally {
    busy = false;
    button("save").disabled = false;
    render();
  }
});
const cancel = () => { if (!busy) void closeEditor().catch(failed); };
button("cancel").addEventListener("click", cancel);
addEventListener("keydown", (event) => {
  if (gesture?.last && (event.key === "Shift" || event.key === "Alt")) dragTo(gesture.last, event);
  if (event.key === "Escape") {
    if (gesture) endGesture(false);
    else cancel();
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  if ((event.target as HTMLElement).closest("input, textarea")) return;
  event.preventDefault();
  stepHistory(key === "y" || event.shiftKey);
});
addEventListener("keyup", (event) => {
  if (gesture?.last && (event.key === "Shift" || event.key === "Alt")) dragTo(gesture.last, event);
});
addEventListener("blur", () => endGesture(false));
new ResizeObserver(() => {
  sizeCanvas();
  updateOverlays();
  render();
}).observe(frame);

sizeCanvas();
updateOverlays();
onLangChange(renderLocales);
renderLocales();
void onConfigChanged((cfg) => {
  followConfigLanguage(cfg);
  if (draft) {
    updateConfig(cfg);
    void renderBackground(cfg).catch(failed);
  }
}).catch(console.warn);
void onEditorOpen(() => boxes[selected].focus({ preventScroll: true })).catch(console.warn);
void load().catch(failed);
