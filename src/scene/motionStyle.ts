/** Edit-style lyric looks, picked from the tray (ids match MOTIONS in src-tauri/src/tray.rs). */
export type MotionStyle = "instagram" | "cinematic" | "hard";

export const MOTION_STYLES: MotionStyle[] = ["instagram", "cinematic", "hard"];

export const DEFAULT_MOTION: MotionStyle = "instagram";

export function isMotionStyle(value: unknown): value is MotionStyle {
  return MOTION_STYLES.includes(value as MotionStyle);
}
