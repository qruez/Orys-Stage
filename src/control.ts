// Dev only: run this page in a plain browser tab with a stand-in Tauri bridge.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) await import("./dev/tauriMock");
import { getCurrentWindow } from "@tauri-apps/api/window";
import "@fontsource-variable/big-shoulders-display";
import { onLangChange, t, type Key } from "./i18n";
import {
  backgroundDir,
  fileUrl,
  getAutostart,
  getConfig,
  getManualPause,
  onConfigChanged,
  onManualPause,
  pickBackground,
  quitApp,
  setAutostart,
  setManualPause,
  setSetting,
  showEditor,
  type Config,
  type Setting,
} from "./ipc";
import { startLanguage } from "./language";
import { fontLabel, LYRIC_FONTS } from "./scene/fonts";
import { MOTION_STYLES } from "./scene/motionStyle";
import { NICKNAME_STYLES, nicknameColour, NicknameView } from "./scene/nickname";
import { SCENES } from "./scenes/scenes";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Picked to read on dark and bright wallpapers alike; "null" follows the song. */
const SWATCHES: { value: string | null; label: Key }[] = [
  { value: null, label: "colour.song" },
  { value: "#f5f1e8", label: "colour.white" },
  { value: "#ff4d6d", label: "colour.red" },
  { value: "#ffb347", label: "colour.amber" },
  { value: "#7cf2c8", label: "colour.mint" },
  { value: "#7aa7ff", label: "colour.sky" },
  { value: "#c58bff", label: "colour.lavender" },
];
const LANGUAGES: { value: string; label: Key }[] = [
  { value: "", label: "lang.auto" },
  { value: "tr", label: "lang.tr" },
  { value: "en", label: "lang.en" },
];

const OWN_ICON =
  '<svg class="own-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M3.5 16l5-5 4 4 2.5-2.5 5.5 5.5"/><circle cx="15.5" cy="9.5" r="1.5"/></svg>';

const sceneKey = (id: string) => (id ? (`sceneName.${id}` as Key) : "scene.own");
const motionKey = (id: string) => `motion.${id}` as Key;

let config: Config | null = null;
const preview = new NicknameView($("nick-preview"));

/** Saves one change; the wallpaper and this window both hear the new config back. */
function save(setting: Setting): void {
  setSetting(setting).catch((error: unknown) => showStatus(t("status.saveFailed", { error: String(error) }), true));
}

let statusTimer: ReturnType<typeof setTimeout> | undefined;
function showStatus(text: string, error = false): void {
  const status = $("status");
  status.textContent = text;
  status.classList.toggle("is-error", error);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => (status.textContent = ""), 2600);
}

/** A radio whose text follows the UI language. */
function radio(name: string, value: string, label: Key, onPick: () => void): HTMLLabelElement {
  const wrap = document.createElement("label");
  const input = document.createElement("input");
  input.type = "radio";
  input.name = name;
  input.value = value;
  input.addEventListener("change", onPick);
  const text = document.createElement("span");
  text.dataset.i18n = label;
  text.textContent = t(label);
  wrap.append(input, text);
  return wrap;
}

function buildScenes(): void {
  const list = [
    { id: "", live: undefined },
    ...Object.values(SCENES).map((scene) => ({ id: scene.id, live: scene.live })),
  ];
  const host = $("scenes");
  for (const item of list) {
    const tile = radio("scene", item.id, sceneKey(item.id), () => save({ key: "scene", value: item.id || null }));
    tile.className = "scene-tile";
    const art = document.createElement("span");
    art.className = "scene-art";
    // A still of the scene: its backdrop with the figure where it rests.
    if (item.live) {
      const { x, y, h } = item.live.figureRect;
      const figure = picture(item.live.figure);
      figure.className = "scene-figure";
      Object.assign(figure.style, { left: `${x * 100}%`, top: `${y * 100}%`, blockSize: `${h * 100}%` });
      art.append(picture(item.live.backdrop), figure);
    } else {
      // The user's own picture once there is one; until then a drawn frame.
      art.id = "own-art";
      art.innerHTML = OWN_ICON;
    }
    tile.prepend(art);
    host.append(tile);
  }
}

function picture(src: string): HTMLImageElement {
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  img.decoding = "async";
  return img;
}

function fillFonts(select: HTMLSelectElement, defaultLabel: Key): void {
  const first = new Option(t(defaultLabel), "");
  first.dataset.i18n = defaultLabel;
  select.append(first);
  for (const font of LYRIC_FONTS) select.append(new Option(fontLabel(font), font.id));
}

/** Trial fonts carry a word in the UI language, so their labels are rebuilt on a switch. */
function relabelFonts(): void {
  for (const select of [$<HTMLSelectElement>("font"), $<HTMLSelectElement>("nick-font")]) {
    for (const font of LYRIC_FONTS) {
      const option = [...select.options].find((o) => o.value === font.id);
      if (option) option.text = fontLabel(font);
    }
  }
}

function buildSwatches(): void {
  const host = $("nick-colour");
  for (const swatch of SWATCHES) {
    const item = radio("nick-colour", swatch.value ?? "", swatch.label, () => save({ key: "nicknameColour", value: swatch.value }));
    item.className = "swatch";
    item.dataset.i18nAttr = `title:${swatch.label}`;
    item.title = t(swatch.label);
    item.style.setProperty("--swatch", swatch.value ?? "conic-gradient(#ff4d6d, #ffb347, #7cf2c8, #7aa7ff, #c58bff, #ff4d6d)");
    if (!swatch.value) item.classList.add("is-song");
    host.append(item);
  }
  // Any other colour: the native picker, themed to sit in the row.
  const custom = document.createElement("label");
  custom.className = "swatch is-custom";
  custom.dataset.i18nAttr = "title:colour.other";
  custom.title = t("colour.other");
  const input = document.createElement("input");
  input.type = "color";
  input.id = "nick-custom";
  input.dataset.i18nAttr = "aria-label:colour.pick";
  input.setAttribute("aria-label", t("colour.pick"));
  input.addEventListener("change", () => save({ key: "nicknameColour", value: input.value }));
  custom.append(input);
  host.append(custom);
}

function check(name: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${CSS.escape(value)}"]`);
  if (input) input.checked = true;
  else for (const other of document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)) other.checked = false;
}

/** Puts the saved config into the controls without echoing a save back. */
function render(cfg: Config): void {
  config = cfg;
  check("scene", cfg.scene && SCENES[cfg.scene] ? cfg.scene : "");
  $<HTMLSelectElement>("font").value = cfg.font ?? "";
  check("motion", cfg.motion ?? "instagram");
  const nick = cfg.nickname;
  const text = $<HTMLInputElement>("nick-text");
  if (document.activeElement !== text) text.value = nick?.text ?? "";
  $<HTMLSelectElement>("nick-font").value = nick?.font ?? "";
  check("nick-style", nick?.style ?? "glow");
  const colour = nicknameColour(nick?.colour);
  const isSwatch = SWATCHES.some((swatch) => swatch.value === colour);
  check("nick-colour", isSwatch ? (colour ?? "") : "__custom");
  const custom = $<HTMLInputElement>("nick-custom");
  if (colour) custom.value = colour;
  custom.parentElement!.classList.toggle("is-on", !isSwatch);
  preview.set(nick && { ...nick, text: nick.text || t("nick.sample") });
  $<HTMLInputElement>("fullscreen").checked = cfg.fullscreen ?? false;
  $<HTMLInputElement>("clock").checked = cfg.clock?.enabled ?? false;
  check("language", cfg.language === "tr" || cfg.language === "en" ? cfg.language : "");
  renderStub(cfg);
  void renderOwnArt(cfg);
}

let ownArtFile: string | null = null;
/** The "own background" tile shows the user's picture (a video keeps the drawn frame). */
async function renderOwnArt(cfg: Config): Promise<void> {
  const file = cfg.background?.kind === "image" ? cfg.background.file : null;
  if (file === ownArtFile) return;
  ownArtFile = file;
  const art = $("own-art");
  if (!file) {
    art.innerHTML = OWN_ICON;
    return;
  }
  const dir = await backgroundDir().catch(() => null);
  if (ownArtFile !== file) return;
  if (dir) art.replaceChildren(picture(fileUrl(`${dir}/${file}`)));
  else art.innerHTML = OWN_ICON;
}

/** The ticket fields: what the desktop is showing now. */
function renderStub(cfg: Config): void {
  const scene = cfg.scene && SCENES[cfg.scene] ? cfg.scene : "";
  $("stub-scene").textContent = t(sceneKey(scene));
  const font = LYRIC_FONTS.find((f) => f.id === cfg.font);
  $("stub-font").textContent = font ? fontLabel(font) : t("font.default");
  $("stub-motion").textContent = t(motionKey(cfg.motion ?? "instagram"));
}

function renderPause(paused: boolean): void {
  const button = $("pause");
  button.setAttribute("aria-pressed", String(paused));
  button.textContent = t(paused ? "app.resume" : "app.pause");
}

function wire(): void {
  $<HTMLSelectElement>("font").addEventListener("change", (e) => {
    save({ key: "font", value: (e.target as HTMLSelectElement).value || null });
  });
  $<HTMLSelectElement>("nick-font").addEventListener("change", (e) => {
    save({ key: "nicknameFont", value: (e.target as HTMLSelectElement).value || null });
  });

  // Typing previews at once and saves after a short pause, not on every key.
  const text = $<HTMLInputElement>("nick-text");
  let typing: ReturnType<typeof setTimeout> | undefined;
  text.addEventListener("input", () => {
    if (config?.nickname) preview.set({ ...config.nickname, text: text.value || t("nick.sample") });
    clearTimeout(typing);
    typing = setTimeout(() => save({ key: "nicknameText", value: text.value }), 350);
  });

  $<HTMLInputElement>("fullscreen").addEventListener("change", (e) => {
    save({ key: "fullscreen", value: (e.target as HTMLInputElement).checked });
  });
  $<HTMLInputElement>("clock").addEventListener("change", (e) => {
    save({ key: "clockEnabled", value: (e.target as HTMLInputElement).checked });
  });
  $<HTMLInputElement>("autostart").addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    try {
      input.checked = await setAutostart(input.checked);
    } catch (error) {
      input.checked = !input.checked;
      showStatus(t("status.autostartFailed", { error: String(error) }), true);
    }
  });

  $("edit").addEventListener("click", () => void showEditor());
  $("background").addEventListener("click", async () => {
    const next = await pickBackground().catch((error: unknown) => {
      showStatus(t("status.backgroundFailed", { error: String(error) }), true);
      return null;
    });
    if (next) showStatus(t("status.backgroundChanged"));
  });
  $("pause").addEventListener("click", () => {
    const paused = $("pause").getAttribute("aria-pressed") !== "true";
    renderPause(paused);
    void setManualPause(paused);
  });
  $("quit").addEventListener("click", () => void quitApp());

  const win = getCurrentWindow();
  $("minimize").addEventListener("click", () => void win.minimize());
  $("close").addEventListener("click", () => void win.close());
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !(e.target instanceof HTMLSelectElement)) void win.close();
  });
}

async function start(): Promise<void> {
  buildScenes();
  fillFonts($("font"), "font.default");
  fillFonts($("nick-font"), "font.defaultSegoe");
  for (const id of MOTION_STYLES) {
    $("motion").append(radio("motion", id, motionKey(id), () => save({ key: "motion", value: id })));
  }
  for (const id of NICKNAME_STYLES) {
    $("nick-style").append(radio("nick-style", id, `style.${id}` as Key, () => save({ key: "nicknameStyle", value: id })));
  }
  for (const lang of LANGUAGES) {
    $("language").append(radio("language", lang.value, lang.label, () => save({ key: "language", value: lang.value || null })));
  }
  buildSwatches();
  wire();
  onLangChange(() => {
    relabelFonts();
    renderPause($("pause").getAttribute("aria-pressed") === "true");
    if (config) render(config);
  });
  await Promise.all([
    onConfigChanged(render),
    onManualPause(renderPause),
  ]);
  const [cfg, autostart, paused] = await Promise.all([getConfig(), getAutostart(), getManualPause()]);
  await startLanguage(cfg);
  render(cfg);
  $<HTMLInputElement>("autostart").checked = autostart;
  renderPause(paused);
}

void start().catch((error: unknown) => showStatus(t("status.openFailed", { error: String(error) }), true));
