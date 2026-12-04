/**
 * UI language: Turkish or English. The config holds the user's pick (`language`, null = follow
 * Windows); the Rust core reports what Windows uses, so the tray and the windows always agree.
 * Markup carries keys (`data-i18n`, `data-i18n-attr`); code asks `t(key)`.
 */

export type Lang = "tr" | "en";

const TR = {
  // Window chrome
  "app.minimize": "Küçült",
  "app.close": "Pencereyi kapat",
  // Ticket stub
  "stub.scene": "Sahne",
  "stub.font": "Söz yazı tipi",
  "stub.motion": "Animasyon",
  // Sections
  "scene.title": "Sahne",
  "scene.own": "Kendi arka planım",
  "lyrics.title": "Sözler",
  "lyrics.font": "Yazı tipi",
  "lyrics.motion": "Animasyon",
  "font.default": "Varsayılan",
  "font.defaultSegoe": "Varsayılan (Segoe)",
  "font.trial": "deneme",
  "motion.instagram": "Instagram",
  "motion.cinematic": "Sinematik",
  "motion.hard": "Sert",
  "nick.title": "İsim",
  "nick.text": "Yazı",
  "nick.placeholder": "Ekranda görünecek isim",
  "nick.font": "Yazı tipi",
  "nick.style": "Görünüm",
  "nick.colour": "Renk",
  "nick.note": "Yerini ve boyunu Yerleşimi düzenle'den ayarla. Sahneyle birlikte sallanır ama hiç kaybolmaz.",
  "nick.sample": "isim",
  "style.glow": "Parıltı",
  "style.outline": "Kontur",
  "style.solid": "Düz",
  "style.chrome": "Krom",
  "colour.song": "Şarkının rengi",
  "colour.white": "Kırık beyaz",
  "colour.red": "Kızıl",
  "colour.amber": "Kehribar",
  "colour.mint": "Nane",
  "colour.sky": "Gök",
  "colour.lavender": "Lavanta",
  "colour.other": "Başka bir renk",
  "colour.pick": "Başka bir renk seç",
  "screen.title": "Ekran",
  "screen.fullscreen": "Tam ekran",
  "screen.fullscreenNote": "Görev çubuğu duvar kâğıdının üstünde şeffaf olur.",
  "screen.clock": "Saat ve tarih",
  "screen.clockNote": "Ekranda canlı saat ve bugünün tarihi.",
  "screen.edit": "Yerleşimi düzenle",
  "screen.background": "Arka planı değiştir",
  "app.title": "Uygulama",
  "app.language": "Dil",
  "lang.auto": "Sistem",
  "lang.tr": "Türkçe",
  "lang.en": "English",
  "app.autostart": "Windows ile başlat",
  "app.pause": "Duvar kâğıdını duraklat",
  "app.resume": "Duvar kâğıdını sürdür",
  "app.quit": "Orys Stage'den çık",
  // Status line
  "status.saveFailed": "Kaydedilemedi: {error}",
  "status.autostartFailed": "Başlangıç ayarı değişmedi: {error}",
  "status.backgroundFailed": "Arka plan değişmedi: {error}",
  "status.backgroundChanged": "Arka plan değişti",
  "status.openFailed": "Açılamadı: {error}",
  // Editor
  "editor.title": "Orys Stage — Düzenleme",
  "editor.toolbar": "Düzenleme",
  "editor.editing": "Düzenlenen",
  "editor.plain": "Düz duvar kâğıdı",
  "editor.reset": "Sahne düzenini sıfırla",
  "editor.background": "Arka planı değiştir",
  "editor.cancel": "İptal",
  "editor.save": "Kaydet",
  "editor.hint": "Kutuları sürükle, köşeden boyutlandır. Ok tuşları taşır, Alt+ok boyutlandırır, Shift büyük adım atar. Esc iptal eder.",
  "editor.vinyl": "Şimdi çalıyor",
  "editor.vinylAria": "Şimdi çalıyor kartı — sürükle veya ok tuşlarıyla taşı",
  "editor.lyrics": "Sözler",
  "editor.lyricsAria": "Sözler — sürükle veya ok tuşlarıyla taşı",
  "editor.lyricsSample": "Sözler burada akacak",
  "editor.clock": "Saat",
  "editor.clockAria": "Saat ve tarih — sürükle veya ok tuşlarıyla taşı",
  "editor.nick": "İsim",
  "editor.nickAria": "İsim — sürükle veya ok tuşlarıyla taşı",
  // Now playing widget
  "player.seek": "Şarkıda ilerle",
  "player.previous": "Önceki şarkı",
  "player.next": "Sonraki şarkı",
  "player.pause": "Duraklat",
  "player.play": "Oynat",
  "player.volume": "Spotify ses seviyesi",
  "player.search": "Şarkı ara",
  // Scenes
  "sceneName.crown": "Taçlı figür",
  "sceneName.faded": "Solgun anılar",
  "sceneName.yinyang": "Yin Yang",
} as const;

export type Key = keyof typeof TR;

const EN: Record<Key, string> = {
  "app.minimize": "Minimize",
  "app.close": "Close window",
  "stub.scene": "Scene",
  "stub.font": "Lyric font",
  "stub.motion": "Motion",
  "scene.title": "Scene",
  "scene.own": "My own background",
  "lyrics.title": "Lyrics",
  "lyrics.font": "Font",
  "lyrics.motion": "Motion",
  "font.default": "Default",
  "font.defaultSegoe": "Default (Segoe)",
  "font.trial": "trial",
  "motion.instagram": "Instagram",
  "motion.cinematic": "Cinematic",
  "motion.hard": "Hard",
  "nick.title": "Name",
  "nick.text": "Text",
  "nick.placeholder": "The name to show on screen",
  "nick.font": "Font",
  "nick.style": "Look",
  "nick.colour": "Colour",
  "nick.note": "Set its place and size in Edit layout. It shakes with the scene but never disappears.",
  "nick.sample": "name",
  "style.glow": "Glow",
  "style.outline": "Outline",
  "style.solid": "Solid",
  "style.chrome": "Chrome",
  "colour.song": "Song colour",
  "colour.white": "Off-white",
  "colour.red": "Crimson",
  "colour.amber": "Amber",
  "colour.mint": "Mint",
  "colour.sky": "Sky",
  "colour.lavender": "Lavender",
  "colour.other": "Another colour",
  "colour.pick": "Pick another colour",
  "screen.title": "Screen",
  "screen.fullscreen": "Full screen",
  "screen.fullscreenNote": "The taskbar turns see-through over the wallpaper.",
  "screen.clock": "Clock and date",
  "screen.clockNote": "A live clock and today's date on screen.",
  "screen.edit": "Edit layout",
  "screen.background": "Change background",
  "app.title": "App",
  "app.language": "Language",
  "lang.auto": "System",
  "lang.tr": "Türkçe",
  "lang.en": "English",
  "app.autostart": "Start with Windows",
  "app.pause": "Pause wallpaper",
  "app.resume": "Resume wallpaper",
  "app.quit": "Quit Orys Stage",
  "status.saveFailed": "Could not save: {error}",
  "status.autostartFailed": "Start-up setting unchanged: {error}",
  "status.backgroundFailed": "Background unchanged: {error}",
  "status.backgroundChanged": "Background changed",
  "status.openFailed": "Could not open: {error}",
  "editor.title": "Orys Stage — Edit layout",
  "editor.toolbar": "Edit layout",
  "editor.editing": "Editing",
  "editor.plain": "Plain wallpaper",
  "editor.reset": "Reset scene layout",
  "editor.background": "Change background",
  "editor.cancel": "Cancel",
  "editor.save": "Save",
  "editor.hint": "Drag the boxes, resize from the corner. Arrow keys move, Alt+arrow resizes, Shift takes big steps. Esc cancels.",
  "editor.vinyl": "Now playing",
  "editor.vinylAria": "Now playing card — drag or move with the arrow keys",
  "editor.lyrics": "Lyrics",
  "editor.lyricsAria": "Lyrics — drag or move with the arrow keys",
  "editor.lyricsSample": "Lyrics will flow here",
  "editor.clock": "Clock",
  "editor.clockAria": "Clock and date — drag or move with the arrow keys",
  "editor.nick": "Name",
  "editor.nickAria": "Name — drag or move with the arrow keys",
  "player.seek": "Seek in the song",
  "player.previous": "Previous song",
  "player.next": "Next song",
  "player.pause": "Pause",
  "player.play": "Play",
  "player.volume": "Spotify volume",
  "player.search": "Search songs",
  "sceneName.crown": "Crowned figure",
  "sceneName.faded": "Faded memories",
  "sceneName.yinyang": "Yin Yang",
};

const DICTS: Record<Lang, Record<Key, string>> = { tr: TR, en: EN };

let lang: Lang = "tr";
let applied = false;
const listeners = new Set<(lang: Lang) => void>();

export function isLang(value: unknown): value is Lang {
  return value === "tr" || value === "en";
}

/** The user's pick wins; with none, the language Windows reports (anything but Turkish is English). */
export function resolveLang(picked: string | null | undefined, system: string | null | undefined): Lang {
  if (isLang(picked)) return picked;
  return system?.toLowerCase().startsWith("tr") ? "tr" : "en";
}

export function currentLang(): Lang {
  return lang;
}

/** A BCP 47 locale for Intl formatting in the current language. */
export function locale(of: Lang = lang): string {
  return of === "tr" ? "tr-TR" : "en-US";
}

export function t(key: Key, vars?: Record<string, string>): string {
  let text = DICTS[lang][key] ?? TR[key];
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, value);
  return text;
}

/** Translates every marked element under `root`: `data-i18n="key"` sets the text,
 * `data-i18n-attr="aria-label:key; placeholder:key"` sets attributes. */
export function applyI18n(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = el.dataset.i18n as Key;
    if (key in TR) el.textContent = t(key);
  }
  for (const el of root.querySelectorAll<HTMLElement>("[data-i18n-attr]")) {
    for (const pair of (el.dataset.i18nAttr ?? "").split(";")) {
      const [attr, key] = pair.split(":").map((part) => part.trim());
      if (attr && key && key in TR) el.setAttribute(attr, t(key as Key));
    }
  }
  if (root === document) document.documentElement.lang = lang;
}

/** Switches the language, retranslates the page and tells whoever renders text in code. */
export function setLang(next: Lang): void {
  if (applied && next === lang) return;
  applied = true;
  lang = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage off: the next window opens in Turkish for a moment, nothing worse.
  }
  applyI18n();
  for (const listener of listeners) listener(lang);
}

const STORAGE_KEY = "orys-stage-lang";

/** The language the last window used, to paint in it before the config arrives. */
export function cachedLang(): Lang | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isLang(value) ? value : null;
  } catch {
    return null;
  }
}

export function onLangChange(listener: (lang: Lang) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every key, for tests that check both dictionaries are complete. */
export const KEYS = Object.keys(TR) as Key[];
export const DICTIONARIES = DICTS;
