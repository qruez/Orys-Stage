import type { Rect } from "../ipc";
import type { Palette } from "../scene/palette";
import type { LiveSceneDef } from "./live/types";
import type { VfxDef } from "./vfx";

/**
 * A scene: one of the user's wallpapers with its own atmosphere. Depth scenes carry a
 * packed video (colour on the left half, figure matte on the right half) so lyrics can
 * pass behind the figure.
 */
export interface SceneDef {
  id: string;
  /** Packed colour+matte video served from /public (old scenes). */
  packed?: string;
  /** Live layered scene; when set it replaces `packed` and `vfx`. */
  live?: LiveSceneDef;
  /** Fixed scene colours (instead of the album cover's). */
  palette: Palette;
  /** Scene-specific placement, overriding the editor layout while the scene is on. */
  layout: { vinyl: Rect; lyrics: Rect };
  /** Use the edit-style lyric animations and behind/front depth. */
  editLyrics: boolean;
  /** Rising gold sparks. */
  embers: boolean;
  /** Pre-rendered effect clips (rays, shockwave, sparks, drop surge). */
  vfx?: VfxDef;
}

/** Rendered from the current album cover, with no media on the scene stage. */
export const AMBIENT_SCENE_ID = "ambient";

export const SCENES: Record<string, SceneDef> = {
  crown: {
    id: "crown",
    live: {
      backdrop: "/scenes/crown/live/backdrop.webp",
      figure: "/scenes/crown/live/figure.webp",
      // 3D model (250k triangles, 2k WebP textures, meshopt).
      figureGlb: "/scenes/crown/live/figure.glb",
      figureRect: { x: 0.5, y: 0.56, h: 0.86 },
      haze: { back: "/scenes/crown/live/haze-back.mp4", front: "/scenes/crown/live/haze-front.mp4" },
      // Minimal on purpose: only haze moves through the scene. Drops still change the camera angle.
      bursts: { hazeRoll: "/scenes/crown/live/haze-roll.mp4" },
      // Today's crimson, used until a cover gives a colour (and for grey covers).
      defaultColour: [112, 20, 26],
    },
    palette: { accent: [236, 178, 74], deep: [46, 6, 8], stage: null },
    layout: {
      vinyl: { x: 0.03, y: 0.62, w: 0.16, h: 0.28 },
      // A tall column over the figure: stacked lines pass in front of it or behind it.
      lyrics: { x: 0.24, y: 0.1, w: 0.52, h: 0.74 },
    },
    editLyrics: true,
    // The live scene draws its own dust.
    embers: false,
  },
  faded: {
    id: "faded",
    live: {
      // Starry sky over still water, the sword taken out.
      backdrop: "/scenes/faded/live/backdrop.webp",
      // The wallpaper's own sword, shown until the model has loaded.
      figure: "/scenes/faded/live/figure.webp",
      // 3D model of the sword in a bed of lilies (prepared like the crown).
      figureGlb: "/scenes/faded/live/sword.glb",
      figureRect: { x: 0.79, y: 0.335, h: 0.5 },
      figureYawDeg: -80,
      reflection: 0.45,
      // The wallpaper is flat and glowing, not a lit product shot.
      moonlit: { glow: 0.35, halo: 0.4 },
      haze: { back: "/scenes/crown/live/haze-back.mp4", front: "/scenes/crown/live/haze-front.mp4" },
      bursts: { hazeRoll: "/scenes/crown/live/haze-roll.mp4" },
      // Cold moonlight grey, used until a cover gives a colour.
      defaultColour: [70, 78, 96],
    },
    palette: { accent: [214, 224, 244], deep: [6, 8, 14], stage: null },
    layout: {
      vinyl: { x: 0.03, y: 0.72, w: 0.12, h: 0.22 },
      // The open sky left of the sword.
      lyrics: { x: 0.08, y: 0.1, w: 0.56, h: 0.66 },
    },
    editLyrics: true,
    // The live scene draws its own dust.
    embers: false,
  },
  yinyang: {
    id: "yinyang",
    live: {
      // Ink-dark room with a pale glow and faint rings behind the coil (drawn for this scene).
      backdrop: "/scenes/yinyang/live/backdrop.webp",
      // A render of the model, shown until the 3D model has loaded and in the editor.
      figure: "/scenes/yinyang/live/figure.webp",
      // 3D model of a white and a black snake coiled into a yin-yang
      // (optimised from 4.8M triangles to ~290k, 2k WebP textures, meshopt).
      figureGlb: "/scenes/yinyang/live/model.glb",
      figureRect: { x: 0.7, y: 0.52, h: 0.94 },
      // The coil lies flat: tilted toward the viewer and turning slowly on its own axis.
      figureFlat: { tiltDeg: 38, spinDegPerSec: 5 },
      haze: { back: "/scenes/crown/live/haze-back.mp4", front: "/scenes/crown/live/haze-front.mp4" },
      bursts: { hazeRoll: "/scenes/crown/live/haze-roll.mp4" },
      // Neutral cold grey, used until a cover gives a colour.
      defaultColour: [96, 98, 108],
    },
    palette: { accent: [236, 236, 242], deep: [8, 8, 10], stage: null },
    layout: {
      vinyl: { x: 0.03, y: 0.72, w: 0.12, h: 0.22 },
      // The dark half of the room, left of the coil.
      lyrics: { x: 0.06, y: 0.1, w: 0.5, h: 0.7 },
    },
    editLyrics: true,
    embers: false,
  },
};

export function sceneById(id: string | null | undefined): SceneDef | null {
  return (id && SCENES[id]) || null;
}
