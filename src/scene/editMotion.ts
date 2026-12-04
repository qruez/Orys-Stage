import { gsap } from "gsap";
import { CustomEase } from "gsap/CustomEase";
import type { Entrance } from "./stackLayout";

/**
 * Edit-style word entrances, picked from the tray. No overshoot, bounce, elastic, squash
 * or random tumbling: those read as cartoon. Two looks:
 * - "cinematic": words come out of a blur or a mask wipe and settle on a long ease.
 * - "instagram": a left-aligned block; each word snaps in grey and turns white.
 * - "hard": words cut in on the beat in under 0.1 s, with a short punch that decays.
 */
import type { MotionStyle } from "./motionStyle";

gsap.registerPlugin(CustomEase);
/** Fast start, very long settle. */
const CINE = CustomEase.create("cine", "M0,0 C0.12,0.72 0.2,1 1,1");
/** Accelerates into the hit. */
const HIT = CustomEase.create("hit", "M0,0 C0.5,0 0.75,0.4 1,1");

/** A negative inset keeps the glow from being clipped once the wipe is open. */
const WIPE_OPEN = "inset(-0.3em -0.3em -0.3em -0.3em)";
const REST: gsap.TweenVars = { x: 0, y: 0, rotation: 0, skewX: 0, scaleX: 1, scaleY: 1, scale: 1, opacity: 1 };

/** Blur is a GPU pass per word per frame: at most two blurring words, heroes always. */
let blurring = 0;
const MAX_BLURRING = 2;

/** Flicker guard, well under 3 flashes a second. */
let lastFlash = 0;
function canFlash(): boolean {
  const now = performance.now();
  if (now - lastFlash < 400) return false;
  lastFlash = now;
  return true;
}

function cinematic(tl: gsap.core.Timeline, word: HTMLElement, entrance: Entrance, p: number, hero: boolean, onImpact: () => void): void {
  const blur = hero || blurring < MAX_BLURRING;
  if (blur) {
    blurring++;
    const release = () => { blurring = Math.max(0, blurring - 1); };
    tl.eventCallback("onComplete", release);
    tl.eventCallback("onInterrupt", release);
  }
  const b = (px: number) => `blur(${blur ? px : 0}px)`;
  switch (entrance) {
    case "slam":
      tl.set(word, { y: "-0.3em", scale: 1.08, opacity: 0, filter: b(10) })
        .to(word, { ...REST, filter: "blur(0px)", duration: 0.6, ease: "expo.out" })
        .call(onImpact, [], 0.12);
      break;
    case "zoom":
      tl.set(word, { scale: 1.3 + 0.1 * p, opacity: 0, filter: b(14) })
        .to(word, { ...REST, filter: "blur(0px)", duration: 0.75, ease: CINE })
        .call(onImpact, [], 0.15);
      break;
    case "rise":
      tl.set(word, { y: "0.45em", opacity: 0, clipPath: "inset(100% -0.3em -0.3em -0.3em)" })
        .to(word, { ...REST, clipPath: WIPE_OPEN, duration: 0.65, ease: "power4.out" });
      break;
    case "drop":
      tl.set(word, { y: "-0.45em", opacity: 0, clipPath: "inset(-0.3em -0.3em 100% -0.3em)" })
        .to(word, { ...REST, clipPath: WIPE_OPEN, duration: 0.65, ease: "power4.out" });
      break;
    case "slideL":
    case "slideR": {
      const d = entrance === "slideL" ? -1 : 1;
      // scaleX stands in for tracking: letter-spacing would relayout every frame.
      tl.set(word, {
        x: `${d * 0.5}em`, scaleX: 1.14, opacity: 0,
        clipPath: d < 0 ? "inset(-0.3em 100% -0.3em -0.3em)" : "inset(-0.3em -0.3em -0.3em 100%)",
      }).to(word, { ...REST, clipPath: WIPE_OPEN, duration: 0.7, ease: "expo.out" });
      break;
    }
    default: {
      const d = entrance === "swingL" ? -1 : 1;
      tl.set(word, { rotation: d * 3, x: `${d * 0.2}em`, opacity: 0, filter: b(6) })
        .to(word, { ...REST, filter: "blur(0px)", duration: 0.8, ease: CINE });
    }
  }
}

/**
 * Instagram lyrics, cut like a lyric edit: the word appears grey, snaps into place (a small
 * scale settle, no overshoot) and turns white as it is sung. Nothing slides or bounces.
 */
function instagram(tl: gsap.core.Timeline, word: HTMLElement, p: number, hero: boolean, onImpact: () => void): void {
  tl.set(word, { ...REST, scale: hero ? 1.08 + 0.04 * p : 1.04, opacity: 0.4 })
    .call(onImpact)
    .to(word, { scale: 1, duration: 0.14, ease: "expo.out" })
    .to(word, { opacity: 1, duration: 0.18, ease: "power2.out" }, 0.06);
}

function hard(tl: gsap.core.Timeline, word: HTMLElement, entrance: Entrance, p: number, onImpact: () => void): void {
  const punch = 1.06 + 0.04 * p;
  switch (entrance) {
    case "slam":
      tl.set(word, { y: "-0.5em", opacity: 0 })
        .to(word, { y: 0, opacity: 1, duration: 0.07, ease: HIT })
        .call(onImpact)
        .set(word, { scale: punch })
        .to(word, { ...REST, duration: 0.18, ease: "expo.out" });
      break;
    case "zoom":
      tl.set(word, { scale: 1.5 + 0.2 * p, opacity: 0 })
        .to(word, { scale: 1, opacity: 1, duration: 0.08, ease: "power4.in" })
        .call(onImpact)
        .to(word, { ...REST, duration: 0.01 });
      break;
    case "rise":
      tl.set(word, { y: "0.2em", opacity: 0 })
        .to(word, { y: 0, opacity: 1, duration: 0.05, ease: "none" })
        .call(onImpact)
        .fromTo(word, { scale: 1.05 }, { ...REST, duration: 0.15, ease: "power3.out" });
      break;
    case "drop":
      tl.set(word, { ...REST, opacity: 0 }).call(onImpact);
      if (canFlash()) {
        tl.to(word, { opacity: 1, duration: 0.04, ease: "none" })
          .to(word, { opacity: 0.3, duration: 0.04, ease: "none" })
          .to(word, { opacity: 1, duration: 0.04, ease: "none" });
      } else {
        tl.to(word, { opacity: 1, duration: 0.04, ease: "none" });
      }
      break;
    case "slideL":
    case "slideR": {
      const d = entrance === "slideL" ? -1 : 1;
      tl.set(word, { x: `${d * 1.1}em`, scaleX: 1.25, opacity: 0 })
        .to(word, { ...REST, duration: 0.1, ease: "expo.out" })
        .call(onImpact, [], 0.04);
      break;
    }
    default: {
      const d = entrance === "swingL" ? -1 : 1;
      tl.set(word, { rotation: d * 5, scale: 1.08, opacity: 0 })
        .to(word, { ...REST, duration: 0.1, ease: "power4.out" })
        .call(onImpact, [], 0.03);
    }
  }
}

/** One word's entrance. `power` (0.6..1.4) follows the music; heroes hit harder. */
export function editEntrance(
  style: MotionStyle,
  word: HTMLElement,
  entrance: Entrance,
  power: number,
  hero: boolean,
  onImpact: () => void,
): gsap.core.Timeline {
  const tl = gsap.timeline();
  const p = hero ? power * 1.35 : power;
  if (style === "instagram") instagram(tl, word, p, hero, onImpact);
  else if (style === "hard") hard(tl, word, entrance, p, onImpact);
  else cinematic(tl, word, entrance, p, hero, onImpact);
  // Dropping the filter and clip frees the word's extra GPU surface.
  tl.set(word, { clearProps: "filter,clipPath" });
  return tl;
}

/** Delay between words revealed together: hard cuts stay on the beat. */
export function editStagger(style: MotionStyle): number {
  return style === "cinematic" ? 0.08 : 0.03;
}

/** How a stacked line leaves. Never blur the whole line: it is screen-sized. */
export function editExit(style: MotionStyle): gsap.TweenVars {
  // Instagram clears the block on the cut, so lines never overlap.
  if (style === "instagram") return { opacity: 0, duration: 0.04, ease: "none" };
  return style === "hard"
    ? { opacity: 0, scale: 1.04, duration: 0.07, ease: "power4.in" }
    : { opacity: 0, y: "-0.15em", scale: 1.03, duration: 0.3, ease: "power2.in" };
}

