import gsap from "gsap";
import { core } from "./stackLayout";

/**
 * Words with a scripted moment of their own. The effect is built over the time the word is
 * held (until the next word starts), so a drawn-out "tutuşursam" keeps burning while the singer
 * waits, and "lay low" sinks and holds. Effects only touch the inner box of the word (opacity,
 * scale, translate), so they sit on top of whatever entrance the word has.
 */
export type CueKind = "ignite" | "hush" | "freeze" | "pulse";

interface CueWords {
  kind: CueKind;
  /** Whole words (a Turkish ending or an English plural may follow). */
  words: string[];
  /** Distinctive stems that take any ending ("tutuş" -> "tutuşursam"). */
  stems: string[];
  /** Two-word phrases; the cue lands on the last word. */
  phrases: [string, string][];
}

const CUES: CueWords[] = [
  {
    kind: "ignite",
    words: ["alev", "ateş", "ignite", "flame", "fire", "burn", "burning", "burned", "blaze", "inferno", "wildfire"],
    stems: ["tutuş", "alevlen", "yangın"],
    phrases: [["set", "fire"]],
  },
  {
    kind: "hush",
    words: ["hush", "quiet", "silent", "shh", "whisper"],
    stems: ["fısılda", "fısıl", "sessiz", "whisper"],
    phrases: [["lay", "low"], ["keep", "quiet"]],
  },
  {
    kind: "freeze",
    words: ["frozen", "frost", "icy", "buz", "buzlar", "donmuş"],
    stems: ["dondur", "donuyor", "freez", "buzdan"],
    phrases: [],
  },
  {
    kind: "pulse",
    words: ["kalp", "heart", "heartbeat"],
    stems: ["kalbim", "kalbin", "kalbi", "heartbeat"],
    phrases: [],
  },
];

const ENDING = /^(?:l[ae]r|[ıiuü]m|[ıiuü]n|s[ıiuü]|[ıiuü]|y[ıiuü]|[ae]|y[ae]|n[ae]|[dt][ae]n?|s|es)$/u;

/** The cue a word carries, given the word before it (if any). */
export function cueFor(text: string, prev?: string): CueKind | null {
  const word = core(text);
  if (word.length < 3) return null;
  const before = prev === undefined ? "" : core(prev);
  for (const cue of CUES) {
    if (cue.phrases.some(([a, b]) => before === a && word === b)) return cue.kind;
    if (cue.stems.some((stem) => word.startsWith(stem))) return cue.kind;
    if (cue.words.some((w) => word === w || (word.startsWith(w) && ENDING.test(word.slice(w.length))))) return cue.kind;
  }
  return null;
}

/** Wraps a cue word's text in an inner box plus a tinted copy that the effect fades in. */
export function dressCueWord(span: HTMLElement, kind: CueKind): void {
  const text = span.textContent ?? "";
  const doc = span.ownerDocument;
  const inner = doc.createElement("span");
  inner.className = "cue-inner";
  const base = doc.createElement("span");
  base.className = "cue-text";
  base.textContent = text;
  const fx = doc.createElement("span");
  fx.className = "cue-fx";
  fx.setAttribute("aria-hidden", "true");
  fx.textContent = text;
  inner.append(base, fx);
  span.replaceChildren(inner);
  span.dataset.cue = kind;
}

/** Seconds a word is held, kept to a range the effects can fill. */
export function holdSeconds(startMs: number, nextMs: number): number {
  return Math.min(3.2, Math.max(0.5, (nextMs - startMs) / 1000));
}

/** Plays the cue of `span` over `hold` seconds. Returns the timeline so the caller can pause it. */
export function playCue(span: HTMLElement, hold: number): gsap.core.Timeline | null {
  const kind = span.dataset.cue as CueKind | undefined;
  const inner = span.querySelector<HTMLElement>(".cue-inner");
  const fx = span.querySelector<HTMLElement>(".cue-fx");
  if (!kind || !inner || !fx) return null;
  const tl = gsap.timeline();
  switch (kind) {
    case "ignite":
      // Heat builds for the whole hold, flickers slowly, then flares and settles warm.
      tl.fromTo(fx, { opacity: 0 }, { opacity: 1, duration: hold * 0.75, ease: "power2.in" }, 0)
        .to(inner, { scale: 1.1, yPercent: -5, duration: hold, ease: "power1.in" }, 0)
        .to(inner, { scale: 1.26, duration: 0.14, ease: "power3.out" }, hold)
        .to(inner, { scale: 1, yPercent: 0, duration: 0.7, ease: "expo.out" }, hold + 0.14)
        .to(fx, { opacity: 0.55, duration: 0.7, ease: "power2.out" }, hold + 0.14);
      break;
    case "hush":
      // Drops away and goes quiet, holds, then comes back up gently.
      tl.to(inner, { scale: 0.82, yPercent: 16, opacity: 0.5, duration: 0.45, ease: "power3.out" }, 0)
        .to(fx, { opacity: 0.8, duration: 0.45, ease: "power2.out" }, 0)
        .to(inner, { scale: 1, yPercent: 0, opacity: 1, duration: 0.6, ease: "power2.inOut" }, Math.max(0.45, hold))
        .to(fx, { opacity: 0, duration: 0.6 }, Math.max(0.45, hold));
      break;
    case "freeze":
      // Snaps icy, stays dead still, then thaws.
      tl.fromTo(fx, { opacity: 0 }, { opacity: 1, duration: 0.12, ease: "power4.out" }, 0)
        .fromTo(inner, { scale: 1.08 }, { scale: 1, duration: 0.3, ease: "expo.out" }, 0)
        .to(fx, { opacity: 0, duration: 0.8, ease: "power1.inOut" }, Math.max(0.3, hold));
      break;
    case "pulse": {
      // Two beats, then a rest, for as long as the word is held.
      const beats = Math.max(1, Math.round(hold / 0.9));
      for (let b = 0; b < beats; b++) {
        const at = b * 0.9;
        tl.to(inner, { scale: 1.2, duration: 0.1, ease: "power2.out" }, at)
          .to(inner, { scale: 1, duration: 0.14, ease: "power2.in" }, at + 0.1)
          .to(inner, { scale: 1.12, duration: 0.1, ease: "power2.out" }, at + 0.26)
          .to(inner, { scale: 1, duration: 0.3, ease: "power2.in" }, at + 0.36);
      }
      tl.fromTo(fx, { opacity: 0 }, { opacity: 0.85, duration: 0.2 }, 0).to(fx, { opacity: 0, duration: 0.5 }, hold);
      break;
    }
  }
  return tl;
}
