import { describe, expect, it } from "vitest";
import { LYRIC_FONTS, applyLyricFont, fontLabel, lyricFontById } from "./fonts";

describe("lyric fonts", () => {
  it("names every font for the control window", () => {
    for (const font of LYRIC_FONTS) expect(fontLabel(font)).not.toBe("");
    expect(new Set(LYRIC_FONTS.map((font) => font.id)).size).toBe(LYRIC_FONTS.length);
  });

  it("clears the override for the built-in fonts", async () => {
    const root = document.createElement("div");
    root.style.setProperty("--lyric-font", '"Anton"');
    await applyLyricFont(null, root);
    expect(root.style.getPropertyValue("--lyric-font")).toBe("");
    expect(lyricFontById("nope")).toBeNull();
  });
});
