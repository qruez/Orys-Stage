import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
const { NicknameView, fitScale, nicknameColour, nicknameStyle } = await import("./nickname");

const cfg = (text: string, extra = {}) => ({
  text, font: null, style: "outline", colour: "#ff3366", rect: { x: 0, y: 0, w: 0.3, h: 0.1 }, ...extra,
});

describe("nickname", () => {
  it("shrinks wide text to its box but never grows it", () => {
    expect(fitScale(400, 200)).toBe(0.5);
    expect(fitScale(100, 200)).toBe(1);
    expect(fitScale(0, 200)).toBe(1);
  });

  it("accepts only known styles and hex colours", () => {
    expect(nicknameStyle("chrome")).toBe("chrome");
    expect(nicknameStyle("comic-sans")).toBe("glow");
    expect(nicknameColour("#A0b1C2")).toBe("#A0b1C2");
    expect(nicknameColour("red; background:url(x)")).toBeNull();
  });

  it("shows the name with its style and hides when it is empty", () => {
    const box = document.createElement("div");
    const view = new NicknameView(box);
    view.set(cfg("orys"));
    expect(box.hidden).toBe(false);
    expect(box.textContent).toBe("orys");
    expect(box.dataset.style).toBe("outline");
    expect(box.style.getPropertyValue("--nick-colour")).toBe("#ff3366");
    view.set(cfg("   ", { colour: null }));
    expect(box.hidden).toBe(true);
    expect(box.style.getPropertyValue("--nick-colour")).toBe("");
  });
});
