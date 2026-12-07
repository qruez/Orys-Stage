import { describe, expect, it } from "vitest";
import { ambientVariables, AMBIENT_DEFAULTS, applyVariables, lyricVariables } from "./appearance";
import { motionPosition } from "./lyrics";

describe("wallpaper appearance", () => {
  it("uses the cover for defaults and maps typography to playback CSS values", () => {
    const defaults = lyricVariables({});
    expect(defaults["--lyric-scale"]).toBe("1");
    expect(defaults["--lyric-colour"]).toContain("--lyric-cover");
    expect(defaults["--focus-sung"]).toContain("--lyric-cover");
    expect(defaults["--focus-dim"]).toBe("0.45");

    const style = lyricVariables({ lyricAppearance: {
      scale: 1.4, lineSpacing: 1.25, letterSpacing: -0.05, weight: 600, alignment: "right", colourMode: "scene",
    } }, 2);
    expect(style).toMatchObject({
      "--lyric-scale": "1.4",
      "--lyric-line-spacing": "1.25",
      "--lyric-letter-spacing": "-0.05em",
      "--lyric-weight-offset": "-150",
      "--lyric-align": "right",
      "--lyric-row-align": "end",
      "--lyric-motion-time": "0.5",
    });
    expect(style["--lyric-colour"]).toContain("--lyric-scene");
  });

  it("uses the custom lyric accent when Focus follows the cover and supports independent Focus colours", () => {
    const lyricAppearance = { colourMode: "custom", colour: "#032e57", accentMode: "custom", accent: "#9cfabb" } as const;
    expect(lyricVariables({ lyricAppearance })).toMatchObject({
      "--lyric-colour": "#032e57", "--lyric-glow": "#9cfabb", "--focus-glow": "#9cfabb",
    });
    expect(lyricVariables({
      lyricAppearance,
      focusAppearance: { followCover: false, sungColour: "#fafafa", glowColour: "#eebbaa", glowStrength: 0.7, unsungLevel: 0.2 },
    })).toMatchObject({
      "--focus-sung": "#fafafa", "--focus-glow": "#eebbaa", "--focus-glow-strength": "70%", "--focus-dim": "0.2",
    });
  });

  it("applies live ambient variables to an element", () => {
    const element = document.createElement("div");
    applyVariables(element, ambientVariables({ ...AMBIENT_DEFAULTS, blur: 62, scrim: 0.73 }));
    expect(element.style.getPropertyValue("--ambient-blur")).toBe("62px");
    expect(element.style.getPropertyValue("--ambient-scrim")).toBe("0.73");
  });

  it("changes animation speed without revealing the next word ahead of the song", () => {
    const timing = [{ i: 0, start: 100, end: 400 }, { i: 1, start: 400, end: 650 }];
    expect(motionPosition(timing, 180, 2)).toBe(260);
    expect(motionPosition(timing, 180, 0.5)).toBe(140);
    expect(motionPosition(timing, 399, 2)).toBeLessThan(400);
    expect(motionPosition(timing, 400, 0.5)).toBe(400);
  });
});
