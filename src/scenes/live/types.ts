import type { Rgb } from "../../scene/palette";
import type { BurstKind } from "./bursts";

export interface LivePose {
  yawDeg: number;
  pitchDeg: number;
  dolly: number; // 0..1 push-in
  rollDeg: number;
}

export interface LiveSceneDef {
  backdrop: string;
  figure: string;
  figureGlb?: string;
  /** Turns the model about its vertical axis (degrees) so it faces like the wallpaper. */
  figureYawDeg?: number;
  /** A flat model (a coil lying on the floor): sized by its width, not its height, and
   *  centred on `figureRect` instead of standing on it. */
  figureFlat?: {
    /** Tilts the top of the model toward the camera (degrees). */
    tiltDeg: number;
    /** Slow turn about the model's own vertical axis (degrees per second). */
    spinDegPerSec: number;
  };
  /** Opacity of a mirror copy of the model under its base: the figure stands in still water. */
  reflection?: number;
  /** Soft cool light instead of the warm studio key; white parts glow from their own colour
   *  (`glow`, emissive strength) with a halo of `halo` strength behind the model. */
  moonlit?: { glow: number; halo: number };
  figureRect: { x: number; y: number; h: number }; // centre and height as screen fractions at rest
  haze: { back: string; front: string };
  bursts: Partial<Record<BurstKind, string>>;
  defaultColour: Rgb;
}
