import type { Rect } from "./ipc";

export interface Size { w: number; h: number }
export interface Point { x: number; y: number }
export type Grip = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
export const GRIPS: readonly Grip[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function toPixels(rect: Rect, view: Size): Rect {
  return { x: rect.x * view.w, y: rect.y * view.h, w: rect.w * view.w, h: rect.h * view.h };
}

export function toFractions(rect: Rect, view: Size): Rect {
  return toPixels(rect, { w: 1 / view.w, h: 1 / view.h });
}

export function boundRect(rect: Rect, view: Size, min: number): Rect {
  const w = clamp(rect.w, Math.min(min, view.w), view.w);
  const h = clamp(rect.h, Math.min(min, view.h), view.h);
  return { x: clamp(rect.x, 0, view.w - w), y: clamp(rect.y, 0, view.h - h), w, h };
}

interface ResizeOptions {
  min: number;
  center?: boolean;
  lock?: boolean;
  drive?: "x" | "y";
}

export function resizeRect(start: Rect, grip: Grip, delta: Point, view: Size, options: ResizeOptions): Rect {
  const sx = grip.includes("e") ? 1 : grip.includes("w") ? -1 : 0;
  const sy = grip.includes("s") ? 1 : grip.includes("n") ? -1 : 0;
  const factor = options.center ? 2 : 1;
  const centerX = options.center || sx === 0;
  const centerY = options.center || sy === 0;
  const anchorX = start.x + start.w * (centerX ? 0.5 : sx < 0 ? 1 : 0);
  const anchorY = start.y + start.h * (centerY ? 0.5 : sy < 0 ? 1 : 0);
  const available = (anchor: number, span: number, center: boolean, sign: number) =>
    center ? 2 * Math.min(anchor, span - anchor) : sign < 0 ? anchor : span - anchor;
  const maxW = available(anchorX, view.w, centerX, sx);
  const maxH = available(anchorY, view.h, centerY, sy);
  const requestedW = start.w + delta.x * sx * factor;
  const requestedH = start.h + delta.y * sy * factor;
  let w = clamp(requestedW, Math.min(options.min, maxW), maxW);
  let h = clamp(requestedH, Math.min(options.min, maxH), maxH);

  if (options.lock) {
    const scaleX = requestedW / start.w;
    const scaleY = requestedH / start.h;
    const drive = options.drive ?? (sx === 0 || (sy !== 0 && Math.abs(scaleY - 1) > Math.abs(scaleX - 1)) ? "y" : "x");
    const maxScale = Math.min(maxW / start.w, maxH / start.h);
    const minScale = Math.min(maxScale, options.min / Math.min(start.w, start.h));
    const scale = clamp(drive === "x" ? scaleX : scaleY, minScale, maxScale);
    w = start.w * scale;
    h = start.h * scale;
  }
  return { x: anchorX - w * (centerX ? 0.5 : sx < 0 ? 1 : 0),
    y: anchorY - h * (centerY ? 0.5 : sy < 0 ? 1 : 0), w, h };
}

type Axis = "x" | "y";
type Anchor = 0 | 0.5 | 1;
const ANCHORS: readonly Anchor[] = [0, 0.5, 1];
const position = (rect: Rect, axis: Axis, anchor: Anchor) => rect[axis] + rect[axis === "x" ? "w" : "h"] * anchor;

interface SnapOptions {
  targets: readonly Rect[];
  grid: number;
  threshold: number;
  screen?: boolean;
}

interface Candidate { anchor: Anchor; value: number; delta: number }

function candidates(rect: Rect, axis: Axis, anchors: readonly Anchor[], view: Size, options: SnapOptions): Candidate[] {
  const screen = { x: 0, y: 0, ...view };
  const targets = options.screen === false ? options.targets : [screen, ...options.targets];
  const positions = targets.flatMap((target) => ANCHORS.map((at) => position(target, axis, at)));
  return anchors.flatMap((anchor) => {
    const from = position(rect, axis, anchor);
    const values = [...positions];
    if (options.grid > 0) {
      const grid = Math.round(from / options.grid) * options.grid;
      if (Math.abs(grid - from) <= options.grid * 0.35) values.push(grid);
    }
    return values.map((value) => ({ anchor, value, delta: value - from }));
  }).filter(({ delta }) => Math.abs(delta) <= options.threshold).sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta));
}

function hits(rect: Rect, axis: Axis, candidate: Candidate): boolean {
  return Math.abs(position(rect, axis, candidate.anchor) - candidate.value) < 0.001;
}

export function moveRect(rect: Rect, delta: Point, view: Size, min: number, snap?: SnapOptions) {
  const next = boundRect({ ...rect, x: rect.x + delta.x, y: rect.y + delta.y }, view, min);
  const guides: Partial<Point> = {};
  if (snap) for (const axis of ["x", "y"] as const) {
    for (const candidate of candidates(next, axis, ANCHORS, view, snap)) {
      const proposed = boundRect({ ...next, [axis]: next[axis] + candidate.delta }, view, min);
      if (!hits(proposed, axis, candidate)) continue;
      next[axis] = proposed[axis];
      guides[axis] = candidate.value;
      break;
    }
  }
  return { rect: next, guides };
}

export function resizeWithSnap(start: Rect, grip: Grip, delta: Point, view: Size, options: ResizeOptions, snap?: SnapOptions) {
  let rect = resizeRect(start, grip, delta, view, options);
  const guides: Partial<Point> = {};
  if (!snap) return { rect, guides };
  const axes = (["x", "y"] as const).flatMap((axis) => {
    const sign = grip.includes(axis === "x" ? "e" : "s") ? 1 : grip.includes(axis === "x" ? "w" : "n") ? -1 : 0;
    const anchors: Anchor[] = options.center ? [0, 1] : [sign === 1 ? 1 : 0];
    return sign === 0 ? [] : candidates(rect, axis, anchors, view, snap).map((c) => ({ ...c, axis, sign }));
  }).sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta));
  let adjusted = { ...delta };
  for (const c of axes) {
    if (guides[c.axis] !== undefined) continue;
    const direction = options.center && c.anchor !== (c.sign === 1 ? 1 : 0) ? -1 : 1;
    const trial = { ...adjusted, [c.axis]: (c.value - position(start, c.axis, c.anchor)) * direction };
    const next = resizeRect(start, grip, trial, view, { ...options, drive: c.axis });
    if (!hits(next, c.axis, c)) continue;
    rect = next;
    adjusted = trial;
    guides[c.axis] = c.value;
    if (options.lock) break;
  }
  // A locked resize has one driving axis. Show another guide if the resulting edge already fits it.
  if (options.lock) for (const c of axes) {
    if (guides[c.axis] === undefined && hits(rect, c.axis, c)) guides[c.axis] = c.value;
  }
  return { rect, guides };
}

export class UndoHistory<T> {
  private readonly past: T[] = [];
  private readonly future: T[] = [];

  constructor(private readonly equal: (left: T, right: T) => boolean) {}
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  rebase(update: (entry: T) => T): void {
    for (const entries of [this.past, this.future]) {
      entries.forEach((entry, index) => { entries[index] = update(entry); });
    }
  }

  record(before: T, after: T): void {
    if (this.equal(before, after)) return;
    if (this.past.length === 100) this.past.shift();
    this.past.push(before);
    this.future.length = 0;
  }

  undo(current: T): T | undefined {
    if (!this.canUndo) return undefined;
    this.future.push(current);
    return this.past.pop();
  }

  redo(current: T): T | undefined {
    if (!this.canRedo) return undefined;
    this.past.push(current);
    return this.future.pop();
  }
}
