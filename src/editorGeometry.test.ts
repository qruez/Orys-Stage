import { describe, expect, it } from "vitest";
import { boundRect, GRIPS, moveRect, resizeRect, resizeWithSnap, toFractions, toPixels, UndoHistory } from "./editorGeometry";

const screen = { w: 1000, h: 500 };
const rect = { x: 100, y: 100, w: 200, h: 100 };
const options = { min: 24 };

describe("editor geometry", () => {
  it("round trips screen pixels and config fractions", () => {
    const fraction = toFractions(rect, screen);
    expect(fraction).toEqual({ x: 0.1, y: 0.2, w: 0.2, h: 0.2 });
    expect(toPixels(fraction, screen)).toEqual(rect);
    expect(boundRect({ x: 999, y: -20, w: 1, h: 900 }, screen, 24)).toEqual({ x: 976, y: 0, w: 24, h: 500 });
  });

  it.each([
    ["n", { x: 100, y: 80, w: 200, h: 120 }],
    ["ne", { x: 100, y: 80, w: 230, h: 120 }],
    ["e", { x: 100, y: 100, w: 230, h: 100 }],
    ["se", { x: 100, y: 100, w: 230, h: 80 }],
    ["s", { x: 100, y: 100, w: 200, h: 80 }],
    ["sw", { x: 130, y: 100, w: 170, h: 80 }],
    ["w", { x: 130, y: 100, w: 170, h: 100 }],
    ["nw", { x: 130, y: 80, w: 170, h: 120 }],
  ] as const)("keeps the opposite edges fixed with the %s grip", (grip, result) => {
    expect(resizeRect(rect, grip, { x: 30, y: -20 }, screen, options)).toEqual(result);
  });

  it("keeps the aspect and opposite corner when clamped to an edge", () => {
    const resized = resizeRect(rect, "nw", { x: -400, y: -20 }, screen, { ...options, lock: true });
    expect(resized).toEqual({ x: 0, y: 50, w: 300, h: 150 });
    const narrow = resizeRect(rect, "e", { x: -500, y: 0 }, screen, { ...options, lock: true });
    expect(narrow).toEqual({ x: 100, y: 138, w: 48, h: 24 });
  });

  it("keeps the center fixed for every grip, including when aspect-locked and at the bounds", () => {
    for (const grip of GRIPS) {
      const r = resizeRect(rect, grip, { x: 1000, y: -1000 }, screen, { ...options, center: true, lock: true });
      expect(r.x + r.w / 2).toBeCloseTo(200);
      expect(r.y + r.h / 2).toBeCloseTo(150);
      expect(r.w / r.h).toBeCloseTo(2);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("editor snapping", () => {
  it("snaps the moving center to the screen and the moving edge to another box", () => {
    const peer = { x: 620, y: 186, w: 100, h: 30 };
    const result = moveRect(rect, { x: 298, y: -12 }, screen, 24, { targets: [peer], grid: 0, threshold: 7 });
    expect(result).toEqual({ rect: { ...rect, x: 400, y: 86 }, guides: { x: 500, y: 186 } });
  });

  it("snaps a corner to the grid and another box while keeping the opposite corner fixed", () => {
    const peer = { x: 415, y: 315, w: 60, h: 90 };
    const result = resizeWithSnap(rect, "se", { x: 118, y: 102 }, screen, options,
      { targets: [peer], grid: 25, threshold: 7 });
    expect(result).toEqual({ rect: { ...rect, w: 315, h: 200 }, guides: { x: 415, y: 300 } });
  });

  it("snaps the mirrored edge during a centered drag and shows only the guide that lands", () => {
    const result = resizeWithSnap(rect, "se", { x: 23, y: 11 }, screen, { ...options, center: true, lock: true },
      { targets: [{ x: 75, y: 214, w: 10, h: 5 }], grid: 0, threshold: 5 });
    expect(result.rect).toEqual({ x: 75, y: 87.5, w: 250, h: 125 });
    expect(result.guides).toEqual({ x: 75 });
  });

  it("rejects a guide outside the bounds and can snap to the grid with screen snap off", () => {
    const result = resizeWithSnap(rect, "w", { x: -200, y: 0 }, screen, options,
      { targets: [{ x: -3, y: 0, w: 0, h: 40 }], grid: 0, screen: false, threshold: 7 });
    expect(result.rect.x).toBe(0);
    expect(result.guides).toEqual({});
    const gridOnly = moveRect(rect, { x: 297, y: 2 }, screen, 24, { targets: [], grid: 24, screen: false, threshold: 5 });
    expect(gridOnly.guides.x).toBe(600);
    expect(gridOnly.rect.x).toBe(400);
  });
});

describe("undo and redo", () => {
  it("treats one operation as one entry and clears redo after a new edit", () => {
    const history = new UndoHistory<number>((a, b) => a === b);
    history.record(0, 0);
    expect(history.canUndo).toBe(false);
    history.record(0, 20);
    history.record(20, 99);
    expect(history.undo(99)).toBe(20);
    expect(history.undo(20)).toBe(0);
    expect(history.redo(0)).toBe(20);
    history.record(20, 21);
    expect(history.canRedo).toBe(false);
    expect(history.undo(21)).toBe(20);
  });

  it("can update an external setting in snapshots without losing geometry undo", () => {
    const history = new UndoHistory<{ x: number; scale: number }>((a, b) => a.x === b.x && a.scale === b.scale);
    history.record({ x: 20, scale: 1 }, { x: 30, scale: 1 });
    history.rebase((entry) => ({ ...entry, scale: 1.2 }));
    expect(history.undo({ x: 30, scale: 1.2 })).toEqual({ x: 20, scale: 1.2 });
  });
});
