import type { AmbientAppearance, Config, FocusAppearance, LyricAppearance } from "../ipc";

export const LYRIC_DEFAULTS = {
  scale: 1, lineSpacing: 1, letterSpacing: 0, weight: 750, alignment: "center",
  colourMode: "auto", colour: "#faf5ed", accentMode: "auto", accent: "#f4b05c",
} satisfies LyricAppearance;

export const FOCUS_DEFAULTS = {
  followCover: true, sungColour: "#ffe0ef", unsungLevel: 0.45, glowColour: "#f78bc0", glowStrength: 0.5,
} satisfies FocusAppearance;

export const AMBIENT_DEFAULTS = { blur: 36, scrim: 0.6, hold: 3, intro: true } satisfies AmbientAppearance;
export const MOTION_SPEED_DEFAULT = 1;
export const QUEUE_COUNT_DEFAULT = 5;

type CssVariables = Record<`--${string}`, string>;
const COVER = "var(--lyric-cover, #f4b05c)";
const SCENE = "var(--lyric-scene, #f4b05c)";

export function lyricVariables(config: Pick<Config, "lyricAppearance" | "focusAppearance">, speed = 1): CssVariables {
  const lyrics = { ...LYRIC_DEFAULTS, ...config.lyricAppearance };
  const focus = { ...FOCUS_DEFAULTS, ...config.focusAppearance };
  const glow = lyrics.accentMode === "custom" ? lyrics.accent : COVER;
  const colour = lyrics.colourMode === "custom"
    ? lyrics.colour
    : `color-mix(in oklab, ${lyrics.colourMode === "scene" ? SCENE : COVER} 24%, white)`;
  return {
    "--lyric-scale": String(lyrics.scale),
    "--lyric-line-spacing": String(lyrics.lineSpacing),
    "--lyric-letter-spacing": `${lyrics.letterSpacing}em`,
    "--lyric-weight-offset": String(lyrics.weight - LYRIC_DEFAULTS.weight),
    "--lyric-align": lyrics.alignment,
    "--lyric-justify": lyrics.alignment,
    "--lyric-row-align": { left: "start", center: "center", right: "end" }[lyrics.alignment],
    "--lyric-colour": colour,
    "--lyric-glow": glow,
    "--lyric-motion-time": String(1 / speed),
    "--focus-sung": focus.followCover ? `color-mix(in oklab, ${COVER} 36%, white)` : focus.sungColour,
    "--focus-glow": focus.followCover ? glow : focus.glowColour,
    "--focus-dim": String(focus.unsungLevel),
    "--focus-glow-strength": `${Math.round(focus.glowStrength * 100)}%`,
  };
}

export function ambientVariables(settings: AmbientAppearance): CssVariables {
  return {
    "--ambient-blur": `${settings.blur}px`,
    "--ambient-scrim": String(settings.scrim),
  };
}

export function applyVariables(element: HTMLElement, variables: CssVariables): void {
  for (const [key, value] of Object.entries(variables)) element.style.setProperty(key, value);
}
