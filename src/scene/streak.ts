import { gsap } from "gsap";

/**
 * Motion-blur kit shared by lyric styles. A word that moves sideways is stretched along the travel
 * axis and followed by copies that trail behind it and fade out. Only translate, scale and opacity
 * change, so the effect stays on the compositor and needs no filter.
 */

export type StreakDirection = 1 | -1;

/** Length of an entrance or exit smear, in seconds. */
export const STREAK_DURATION = 0.12;

/** Trailing copies sit this far behind the word (em), nearest first. */
const TRAIL_EM = [0.25, 0.5] as const;
/** Peak opacity of each trailing copy, nearest first. */
const TRAIL_OPACITY = [0.3, 0.15] as const;

/** Scale value that stretches a word along x and optionally squashes it along y. */
export function smearScale(stretch: number, height = 1): string {
  return `${stretch} ${height}`;
}

/** Translate for trailing copy `k`, placed behind the direction of travel `dir`. */
export function trailTranslate(dir: StreakDirection, k: number): string {
  return `${-dir * TRAIL_EM[k]}em 0`;
}

/** Fade trailing copies from their peak opacity to zero, starting `at` seconds into the timeline. */
export function fadeTrail(timeline: ReturnType<typeof gsap.timeline>, copies: readonly HTMLElement[], at: number): void {
  copies.forEach((copy, k) => {
    timeline.fromTo(copy.style, { opacity: TRAIL_OPACITY[k] }, {
      opacity: 0, duration: STREAK_DURATION, ease: "expo.out",
    }, at);
  });
}
