import { afterEach, describe, expect, it, vi } from "vitest";
import { dayWord } from "./clockDay";
import { ClockWidget, formatClock, msToNextMinute } from "./clock";

describe("clock", () => {
  afterEach(() => vi.useRealTimers());

  it("writes the time and a Turkish date", () => {
    const { day, time, date } = formatClock(new Date(2026, 11, 3, 9, 5));
    expect(time).toBe("09:05");
    expect(day).toBe("PERŞEMBE");
    expect(date).toBe("3 ARALIK 2026");
  });

  it("waits only until the minute turns", () => {
    expect(msToNextMinute(new Date(2026, 0, 1, 10, 0, 59, 500))).toBe(500);
    expect(msToNextMinute(new Date(2026, 0, 1, 10, 0, 0, 0))).toBe(60_000);
  });

  it("turns over with the minute and stays hidden until enabled", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 3, 23, 59, 30));
    const box = document.createElement("div");
    const clock = new ClockWidget(box);
    expect(box.hidden).toBe(true);
    clock.setEnabled(true);
    expect(box.hidden).toBe(false);
    expect(box.querySelector(".clock-time")!.textContent).toBe("23:59");
    vi.advanceTimersByTime(31_000);
    expect(box.querySelector(".clock-time")!.textContent).toBe("00:00");
    expect(box.querySelector(".clock-date")!.textContent).toBe("4 ARALIK 2026");
    expect(box.querySelector(".clock-day [role=img]")!.getAttribute("aria-label")).toBe("CUMA");
    clock.setEnabled(false);
    expect(box.hidden).toBe(true);
  });

  it("sets Ç, İ and Ş as a plain letter plus a mark", () => {
    const word = dayWord("ÇARŞAMBA");
    const letters = [...word.querySelectorAll<HTMLElement>(".clock-day-letter")];
    expect(letters.map((l) => l.textContent).join("")).toBe("CARSAMBA");
    expect(letters.map((l) => l.dataset.mark ?? "")).toEqual(["cedilla", "", "", "cedilla", "", "", "", ""]);
    expect(dayWord("PAZARTESİ").querySelector("[data-mark=dot]")!.textContent).toBe("I");
  });
});
