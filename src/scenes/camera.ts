/** Music features from Rust (`audio-frame` event), all 0..1. */
export interface AudioFeatures {
  bass: number;
  mid: number;
  high: number;
  energy: number;
  beat: boolean;
  beatStrength: number;
}

export interface CameraPose {
  /** Scale factor, 1 = rest. */
  zoom: number;
  /** Degrees. */
  rotY: number;
  rotX: number;
  /** Fraction of the layer size (0.006 = 0.6%). */
  shakeX: number;
  shakeY: number;
}

/** Motion caps (anti motion-sickness): the camera never goes further than this. */
export const CAMERA_CAPS = { zoom: 0.07, rotate: 2.2, shake: 0.008 } as const;

/** How fast a kick dies away, in seconds (time constant of the exponential decay). */
export const KICK_DECAY_S = 0.14;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The punch of the last beat at `now`: full strength on the beat, then a fast exponential
 * fall, so a kick reads as one hard push instead of a flicker.
 */
export function kickEnvelope(beatAt: number | null, strength: number, now: number): number {
  if (beatAt === null || now < beatAt) return 0;
  return clamp01(strength) * Math.exp(-(now - beatAt) / KICK_DECAY_S);
}

/**
 * Where the scene camera should be for these features at time `t` (seconds), given the
 * current kick envelope (0..1). Bass presses the camera in (curved so only real low end
 * pushes hard), each kick punches it in and up, energy sways it left and right.
 */
export function cameraPose(f: AudioFeatures, t: number, kick = 0): CameraPose {
  const bass = clamp01(f.bass) ** 1.5;
  const energy = clamp01(f.energy);
  const k = clamp01(kick);
  return {
    zoom: 1 + CAMERA_CAPS.zoom * (0.55 * bass + 0.45 * k),
    rotY: CAMERA_CAPS.rotate * energy * Math.sin(t * 0.6) || 0,
    rotX: CAMERA_CAPS.rotate * 0.4 * energy * Math.sin(t * 0.45 + 1) || 0,
    shakeX: CAMERA_CAPS.shake * 0.6 * k * Math.sin(t * 37) || 0,
    shakeY: -CAMERA_CAPS.shake * k || 0,
  };
}
