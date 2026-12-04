import type { NicknameConfig } from "../ipc";
import { applyFont } from "./fonts";

export const NICKNAME_STYLES = ["glow", "outline", "solid", "chrome"] as const;
export type NicknameStyle = (typeof NICKNAME_STYLES)[number];

export function nicknameStyle(value: unknown): NicknameStyle {
  return NICKNAME_STYLES.includes(value as NicknameStyle) ? (value as NicknameStyle) : "glow";
}

/** A "#rrggbb" colour, or null (follow the song) for anything else. */
export function nicknameColour(value: unknown): string | null {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
}

/** Scale that makes text `textWidth` wide fit `boxWidth` (never grows past 1). */
export function fitScale(textWidth: number, boxWidth: number): number {
  if (textWidth <= 0 || boxWidth <= 0) return 1;
  return Math.min(1, boxWidth / textWidth);
}

/**
 * The user's name on the wallpaper. One line, sized to its box: as tall as the box
 * allows, shrunk only when it would run wider. The stage shakes it with the scene and
 * pulses its light on kicks, but it never fades out.
 */
export class NicknameView {
  private readonly text: HTMLSpanElement;
  private readonly observer: ResizeObserver;

  constructor(private readonly box: HTMLElement) {
    box.classList.add("nickname");
    this.text = document.createElement("span");
    this.text.className = "nickname-text";
    box.replaceChildren(this.text);
    box.hidden = true;
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(box);
  }

  set(cfg: NicknameConfig | undefined): void {
    const text = cfg?.text.trim() ?? "";
    this.box.hidden = text === "";
    this.text.textContent = text;
    this.text.dataset.text = text;
    this.box.dataset.style = nicknameStyle(cfg?.style);
    const colour = nicknameColour(cfg?.colour);
    if (colour) this.box.style.setProperty("--nick-colour", colour);
    else this.box.style.removeProperty("--nick-colour");
    this.fit();
    void applyFont(cfg?.font, this.box, "--nick-font")
      .then(() => this.fit())
      .catch((error: unknown) => console.error("Could not load the nickname font", error));
  }

  /** Kick envelope 0..1 from the stage: the light swells on a hit. */
  setKick(kick: number): void {
    this.box.style.setProperty("--kick", kick.toFixed(3));
  }

  private fit(): void {
    if (this.box.hidden) return;
    this.text.style.setProperty("--fit", "1");
    const scale = fitScale(this.text.scrollWidth, this.box.clientWidth);
    this.text.style.setProperty("--fit", scale.toFixed(4));
  }
}
