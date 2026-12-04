import { describe, expect, it } from "vitest";
import { NowPlaying, formatTime } from "./nowPlaying";

describe("now playing card", () => {
  it("formats times like a player", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(65_400)).toBe("1:05");
    expect(formatTime(3_725_000)).toBe("1:02:05");
  });

  it("shows the track, moves the line and fades out when idle", () => {
    const box = document.createElement("div");
    const card = new NowPlaying(box);
    card.setTrack({ title: "Blow", artist: "Kesha", album: "Cannibal", durationMs: 200_000 });
    card.setPosition(50_000);
    expect(box.querySelector(".now-playing-title")?.textContent).toBe("Blow");
    expect(box.querySelector(".now-playing-artist")?.textContent).toBe("Kesha");
    expect(box.querySelector(".now-playing-time")?.textContent).toBe("0:503:20");
    expect(box.querySelector<HTMLElement>(".now-playing-fill")?.style.scale).toBe("0.25 1");
    card.setPlaying(false);
    expect(card.element.dataset.state).toBe("paused");
    card.clear();
    expect(card.element.dataset.state).toBe("idle");
  });

  it("opens on a press, runs its buttons and folds again", () => {
    const box = document.createElement("div");
    document.body.append(box);
    const card = new NowPlaying(box);
    const calls: string[] = [];
    card.actions = {
      toggle: () => calls.push("toggle"),
      next: () => calls.push("next"),
      previous: () => calls.push("previous"),
      seek: (ms) => calls.push(`seek ${ms}`),
      volume: (level) => calls.push(`volume ${level}`),
      search: () => calls.push("search"),
    };
    card.setOpen(true);
    expect(card.isOpen).toBe(false); // nothing is playing yet: stays folded
    card.setTrack({ title: "Blow", artist: "Kesha", album: "Cannibal", durationMs: 200_000 });

    box.querySelector<HTMLElement>(".now-playing-cover")!.click();
    expect(card.isOpen).toBe(true);

    for (const hit of ["prev", "toggle", "next", "search"]) box.querySelector<HTMLElement>(`[data-hit="${hit}"]`)!.click();
    expect(calls).toEqual(["previous", "toggle", "next", "search"]);

    // A press anywhere else on the wallpaper folds the card.
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(card.isOpen).toBe(false);
    box.remove();
  });
});
