import "@fontsource-variable/league-spartan";
import "../fonts/anurati.css";
import { locale, onLangChange } from "../i18n";
import { dayWord } from "./clockDay";

/** Time and date for the clock widget in the given locale. */
export function formatClock(now: Date, locale = "tr-TR"): { day: string; date: string; time: string; iso: string } {
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(now);
  const day = new Intl.DateTimeFormat(locale, { weekday: "long" }).format(now).toLocaleUpperCase(locale);
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(now).toLocaleUpperCase(locale);
  return { day, date, time, iso: now.toISOString() };
}

/** Milliseconds until the next minute starts, so the clock turns over on time. */
export function msToNextMinute(now: Date): number {
  return 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds());
}

/**
 * The weekday in large Anurati letters, the date under it and the time under that, all
 * centred. It redraws once a minute, right as the minute turns, and again whenever it is
 * shown or the wallpaper resumes.
 */
export class ClockWidget {
  private readonly day: HTMLDivElement;
  private readonly time: HTMLTimeElement;
  private readonly date: HTMLSpanElement;
  private shownDay = "";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private enabled = false;

  constructor(private readonly box: HTMLElement) {
    box.classList.add("clock");
    this.day = document.createElement("div");
    this.day.className = "clock-day";
    this.date = document.createElement("span");
    this.date.className = "clock-date";
    this.time = document.createElement("time");
    this.time.className = "clock-time";
    box.replaceChildren(this.day, this.date, this.time);
    box.hidden = true;
    // A language switch redraws the day, date and time in the new language at once.
    onLangChange(() => {
      this.shownDay = "";
      this.refresh();
    });
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    this.box.hidden = !enabled;
    if (enabled) this.refresh();
    else this.stop();
  }

  /** Redraws now and schedules the next minute (also after a pause or sleep). */
  refresh(): void {
    this.stop();
    if (!this.enabled) return;
    const now = new Date();
    const { day, time, date, iso } = formatClock(now, locale());
    if (day !== this.shownDay) {
      this.shownDay = day;
      this.day.replaceChildren(dayWord(day));
    }
    this.time.textContent = time;
    this.time.dateTime = iso;
    this.date.textContent = date;
    this.timer = setTimeout(() => this.refresh(), msToNextMinute(now) + 50);
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
