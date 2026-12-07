/** Lyric looks shown in the motion picker. */
export const MOTION_STYLES = ["instagram", "cinematic", "hard", "constellation", "poster", "metro", "drift", "focus", "reel"] as const;
export type MotionStyle = typeof MOTION_STYLES[number];

export const DEFAULT_MOTION: MotionStyle = "instagram";

export function isMotionStyle(value: unknown): value is MotionStyle {
  return MOTION_STYLES.includes(value as MotionStyle);
}

/** Times are in playback milliseconds, with one entry for each word. */
export interface WordTiming {
  i: number;
  start: number;
  end: number;
}

export interface TimedLyricLine {
  index: number;
  text: string;
  words: readonly string[];
  timing: readonly WordTiming[];
  lang: string;
}

/** Track real-time motion for pause and cleanup. Looks tween the element's style so GSAP writes individual properties. */
export type TrackLyricAnimation = (animation: gsap.core.Animation, onComplete?: () => void) => void;

/** Find the current word, including the last word when the line is held at its end. */
export function activeWordAt(timing: readonly WordTiming[], ms: number): number {
  return timing.findLastIndex(({ start }) => start <= ms);
}
