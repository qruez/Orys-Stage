import { beforeEach, describe, expect, it } from "vitest";
import { applyI18n, currentLang, DICTIONARIES, KEYS, locale, onLangChange, resolveLang, setLang, t } from "./i18n";
import { formatClock } from "./scene/clock";

describe("i18n", () => {
  beforeEach(() => setLang("tr"));

  it("has every key in both languages, none empty", () => {
    for (const key of KEYS) {
      expect(DICTIONARIES.tr[key], key).toBeTruthy();
      expect(DICTIONARIES.en[key], key).toBeTruthy();
    }
    expect(Object.keys(DICTIONARIES.en).sort()).toEqual([...KEYS].sort());
  });

  it("keeps the same placeholders in both languages", () => {
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const key of KEYS) expect(holes(DICTIONARIES.en[key]), key).toEqual(holes(DICTIONARIES.tr[key]));
  });

  it("lets the user's pick win and otherwise follows Windows", () => {
    expect(resolveLang("en", "tr")).toBe("en");
    expect(resolveLang("tr", "en")).toBe("tr");
    expect(resolveLang(null, "tr")).toBe("tr");
    expect(resolveLang(null, "tr-TR")).toBe("tr");
    expect(resolveLang(undefined, "de-DE")).toBe("en");
    expect(resolveLang("fr", null)).toBe("en");
  });

  it("fills placeholders", () => {
    setLang("en");
    expect(t("status.saveFailed", { error: "disk full" })).toBe("Could not save: disk full");
  });

  it("translates marked text and attributes, and tells listeners", () => {
    document.body.innerHTML = `<button data-i18n="editor.save" data-i18n-attr="aria-label:app.close; title:app.minimize">x</button>`;
    const heard: string[] = [];
    const stop = onLangChange((lang) => heard.push(lang));
    setLang("en");
    const button = document.querySelector("button")!;
    expect(button.textContent).toBe("Save");
    expect(button.getAttribute("aria-label")).toBe("Close window");
    expect(button.getAttribute("title")).toBe("Minimize");
    expect(document.documentElement.lang).toBe("en");
    expect(heard).toEqual(["en"]);
    setLang("en");
    expect(heard).toEqual(["en"]);
    stop();
    setLang("tr");
    applyI18n();
    expect(button.textContent).toBe("Kaydet");
    expect(currentLang()).toBe("tr");
  });

  it("formats the clock in the UI language", () => {
    const at = new Date(2026, 11, 3, 16, 5);
    expect(formatClock(at, locale("en"))).toMatchObject({ day: "THURSDAY", date: "DECEMBER 3, 2026" });
    expect(formatClock(at, locale("tr"))).toMatchObject({ day: "PERŞEMBE", date: "3 ARALIK 2026", time: "16:05" });
  });
});
