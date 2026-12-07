import type { Boxes, Config, Rect } from "../ipc";

/** Where the clock and nickname sit until the editor moves them (matches config.rs). */
export const DEFAULT_CLOCK_RECT: Rect = { x: 0.7, y: 0.05, w: 0.26, h: 0.16 };
export const DEFAULT_NICKNAME_RECT: Rect = { x: 0.05, y: 0.05, w: 0.3, h: 0.1 };
export const DEFAULT_PLAIN_BOXES: Boxes = {
  vinyl: { x: 0.08, y: 0.55, w: 0.18, h: 0.32 },
  lyrics: { x: 0.30, y: 0.68, w: 0.45, h: 0.12 },
};

/**
 * The card and lyrics boxes to use: an edited layout wins, then the scene's own,
 * then the plain-wallpaper boxes.
 */
export function resolveBoxes(cfg: Config, scene: { id: string; layout: Boxes } | null): Boxes {
  if (!scene) return { vinyl: cfg.vinyl, lyrics: cfg.lyrics };
  return cfg.scene_layouts?.[scene.id] ?? scene.layout;
}

export function rectToStyle(r: Rect): { left: string; top: string; width: string; height: string } {
  const percent = (value: number) => Number((value * 100).toFixed(4)) + "%";
  return { left: percent(r.x), top: percent(r.y), width: percent(r.w), height: percent(r.h) };
}

/**
 * Keeps an edited box on screen and at least `min` big. With `square`, the box stays
 * square in pixels: on a screen of aspect W/H, a fraction width w needs height w * W/H.
 */
export function clampRect(r: Rect, opts: { min: number; square?: boolean; aspect?: number }): Rect {
  let w = Math.min(Math.max(r.w, opts.min), 1);
  let h = Math.min(Math.max(r.h, opts.min), 1);
  if (opts.square) {
    const aspect = opts.aspect ?? 1;
    h = w * aspect;
    if (h > 1) {
      h = 1;
      w = 1 / aspect;
    }
  }
  const x = Math.min(Math.max(r.x, 0), 1 - w);
  const y = Math.min(Math.max(r.y, 0), 1 - h);
  return { x, y, w, h };
}

export function applyLayout(
  cfg: Boxes & { clock?: Rect; nickname?: Rect },
  els: { vinyl: HTMLElement; lyrics: HTMLElement; clock?: HTMLElement; nickname?: HTMLElement },
): void {
  Object.assign(els.vinyl.style, rectToStyle(cfg.vinyl));
  Object.assign(els.lyrics.style, rectToStyle(cfg.lyrics));
  if (els.clock && cfg.clock) Object.assign(els.clock.style, rectToStyle(cfg.clock));
  if (els.nickname && cfg.nickname) Object.assign(els.nickname.style, rectToStyle(cfg.nickname));
}
