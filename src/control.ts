// Dev only: use the stand-in Tauri bridge in a plain browser tab.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) await import("./dev/tauriMock");
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getVersion } from "@tauri-apps/api/app";
import "@fontsource-variable/inter";
import { addPreview, CONTROLS, GROUPS, isEdgeLightControl, SECTIONS, sectionInputs, settingFor, type ActionId, type Choice, type Control,
  type ControlState, type GroupId, type InputControl, type SectionId, type SessionKey, type Value } from "./controlSchema";
import { applyI18n, locale, onLangChange, t, type Key } from "./i18n";
import { backgroundDir, closeControl, fileUrl, getAutostart, getConfig, getManualPause, onConfigChanged, onManualPause,
  pickBackground, publishConfigPreview, quitApp, setAutostart, setManualPause, setSettings, showEditor,
  type Config, type ConfigPreview } from "./ipc";
import { followConfigLanguage, startLanguage } from "./language";
import { applyVariables, ambientVariables, AMBIENT_DEFAULTS, lyricVariables } from "./scene/appearance";
import { turnHue } from "./scene/edgeGlow";
import { clampEdgeLight } from "./scene/edgeLightSettings";
import { applyFont } from "./scene/fonts";
import { NicknameView } from "./scene/nickname";
import { FALLBACK_PALETTE, rgbCss } from "./scene/palette";
import { AMBIENT_SCENE_ID, SCENES } from "./scenes/scenes";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const make = <T extends keyof HTMLElementTagNameMap>(tag: T, className?: string) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
};
function translated<T extends HTMLElement>(element: T, key: Key): T {
  element.dataset.i18n = key;
  element.textContent = t(key);
  return element;
}

const ICONS: Record<string, string> = {
  scenes: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="15.5" cy="9" r="1.5"/><path d="m3.5 16 5-4.5 4.5 4 2-2 5 4"/>',
  lyrics: '<path d="M4 6h16M4 11h11M4 16h8m4 0h4m-2-2v4"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2m0 15v2M2.5 12h2m15 0h2M5.3 5.3l1.5 1.5m10.4 10.4 1.5 1.5m0-13.4-1.5 1.5M6.8 17.2l-1.5 1.5"/>',
  widgets: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  display: '<rect x="3" y="4.5" width="18" height="13" rx="2.5"/><path d="M9 21h6m-3-3.5V21"/>',
  advanced: '<path d="M4 6h7m4 0h5M4 12h2m4 0h10M4 18h11m4 0h1"/><circle cx="13" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  reset: '<path d="M4 10a8 8 0 1 1 1.4 6.5M4 4v6h6"/>',
  check: '<path d="m6 12 4 4 8-8"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  nickname: '<path d="M4 18 9.5 6l5.5 12m-9-4h7m4-2c4-2 5 1 5 3v3m0-3h-2c-4 0-3 4 2 2"/>',
  queue: '<path d="M4 6h16M4 12h11M4 18h7m5-3 4 3-4 3z"/>',
  motion: '<path d="M3 12h4l2.5-6 4 12 2.5-6h5"/>',
  focus: '<path d="M8 3H4v4m12-4h4v4M4 17v4h4m12-4v4h-4M8 12h8"/>',
};
const icon = (name: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const tabs = new Map<SectionId, { tab: HTMLButtonElement; panel: HTMLElement; content: HTMLElement; reset: HTMLButtonElement }>();
const inputs = new Map<string, { control: InputControl; row: HTMLElement; reset: HTMLButtonElement; render: (value: Value) => void }>();
const groupResets = new Map<GroupId, { button: HTMLButtonElement; controls: InputControl[] }>();
let configRevision = 0;
let active: SectionId = "scenes";
let state: ControlState | undefined;
let edgeState: ControlState | undefined;
let pendingReset: SectionId = active;
let ownPicture: HTMLElement;
let preview: NicknameView;
let lyricPreview: HTMLElement;
let focusPreview: HTMLElement;
const ambientPreviews: HTMLElement[] = [];
let edgePreview: HTMLElement;
const dialog = $<HTMLDialogElement>("reset-dialog");

type Status = { kind: "idle" | "saving" | "saved" | "error"; key: Key; vars?: Record<string, string> };
let status: Status = { kind: "idle", key: "panel.autosave" };
function paintStatus(): void {
  $("status-bar").dataset.state = status.kind;
  const message = t(status.key, status.vars);
  if ($("status").textContent !== message) $("status").textContent = message;
}
function setStatus(kind: Status["kind"], key: Key, error?: unknown): void {
  status = { kind, key, vars: error === undefined ? undefined : { error: String(error) } };
  paintStatus();
}

interface Edit { control: InputControl; value: Value; awaitingChange: boolean }
const draft = new Map<string, Edit>();
const saving = new Map<string, Edit>();
let timer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> | undefined;
let previewFrame: number | undefined;
let previewKey = "{}";
let previewDelivery = Promise.resolve();

function sendPreview(patch: ConfigPreview): Promise<void> {
  const key = JSON.stringify(patch);
  if (key !== previewKey) {
    previewKey = key;
    previewDelivery = previewDelivery.then(() => publishConfigPreview(patch))
      .catch((error: unknown) => console.warn("Could not preview settings", error));
  }
  return previewDelivery;
}

function pendingPreview(): ConfigPreview {
  const patch: ConfigPreview = {};
  for (const { control, value } of [...saving.values(), ...draft.values()]) addPreview(patch, control, value);
  return patch;
}

function schedulePreview(): void {
  if (previewFrame !== undefined) return;
  previewFrame = requestAnimationFrame(() => {
    previewFrame = undefined;
    void sendPreview(pendingPreview());
  });
}

function valueFor(id: string): Value | undefined {
  const control = inputs.get(id)?.control;
  if (control && isEdgeLightControl(control)) return edgeState && control.read(edgeState);
  const edit = draft.get(id) ?? saving.get(id);
  return edit ? edit.value : state && control?.read(state);
}

function queueEdit(control: InputControl, value: Value, awaitingChange = false): void {
  draft.delete(control.id);
  draft.set(control.id, { control, value, awaitingChange });
}

function choose(control: InputControl, value: Value, live = false): void {
  if (control.group === "edgePreset" && value !== "custom") {
    // A named preset replaces all earlier unsaved Edge Light edits.
    for (const [id, edit] of draft) if (isEdgeLightControl(edit.control)) draft.delete(id);
  }
  const awaitingChange = live && (control.kind === "range" || (control.kind === "colour" && control.commitOnChange));
  queueEdit(control, value, awaitingChange);
  setStatus("saving", "panel.saving");
  render();
  if (control.preview && (live || isEdgeLightControl(control))) schedulePreview();
  if (!live) void flush();
  else if (!awaitingChange) {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), 280);
  }
}

const SESSION = { autostart: setAutostart, pause: setManualPause } satisfies Record<SessionKey, (value: boolean) => Promise<unknown>>;
const hasReadyDraft = () => [...draft.values()].some(({ awaitingChange }) => !awaitingChange);
function flush(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  if (!state || !hasReadyDraft()) return writing ?? Promise.resolve();
  return writing ??= writeDraft(state).finally(() => {
    writing = undefined;
    if (hasReadyDraft() && timer === undefined) return flush();
  });
}

async function writeDraft(current: ControlState): Promise<void> {
  for (const [id, edit] of draft) {
    if (edit.awaitingChange) continue;
    saving.set(id, edit);
    draft.delete(id);
  }
  try {
    const changes = [...saving.values()].flatMap(({ control, value }) => {
      const setting = settingFor(control, value);
      return setting ? [setting] : [];
    });
    const revision = configRevision;
    if (changes.length) {
      const next = await setSettings(changes);
      if (revision === configRevision) receiveConfig(next);
    }
    for (const { control, value } of saving.values()) {
      if (!control.target || typeof value !== "boolean") continue;
      const requested = await SESSION[control.target](value);
      current[control.target] = typeof requested === "boolean" ? requested : value;
    }
    if (!draft.size) setStatus("saved", "panel.saved");
  } catch (error) {
    setStatus("error", "status.saveFailed", error);
  } finally {
    saving.clear();
    render();
    schedulePreview();
  }
}

function receiveConfig(config: Config): void {
  if (!state) return;
  state.config = config;
  followConfigLanguage(config);
  render();
}

const optionLabel = (option: Choice) => typeof option.label === "function" ? option.label() : t(option.label);
const resetAllowed = (button: HTMLButtonElement) => button.getAttribute("aria-disabled") !== "true";
function markReset(button: HTMLButtonElement, enabled: boolean): void {
  button.setAttribute("aria-disabled", String(!enabled));
  button.tabIndex = enabled ? 0 : -1;
}

function activate(section: SectionId, moveFocus = false): void {
  active = section;
  for (const [id, { tab, panel }] of tabs) {
    const selected = id === section;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
  }
  if (moveFocus) tabs.get(section)?.tab.focus();
}

function buildSections(): void {
  for (const [index, section] of SECTIONS.entries()) {
    const tab = make("button", "rail-tab");
    tab.type = "button";
    tab.id = `tab-${section.id}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", `panel-${section.id}`);
    tab.innerHTML = `<span class="rail-icon">${icon(section.id)}</span>`;
    tab.append(translated(make("span"), section.title));
    tab.addEventListener("click", () => activate(section.id));
    tab.addEventListener("keydown", (event) => {
      const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: SECTIONS.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      activate(SECTIONS[(next + SECTIONS.length) % SECTIONS.length].id, true);
    });
    $("tabs").append(tab);

    const panel = make("section", "panel");
    panel.id = `panel-${section.id}`;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    const header = make("header", "panel-heading");
    const heading = make("div");
    heading.append(translated(make("h1"), section.title), translated(make("p"), section.hint));
    const reset = make("button", "button reset-section");
    reset.type = "button";
    reset.innerHTML = icon("reset");
    reset.append(translated(make("span"), "panel.resetSection"));
    reset.addEventListener("click", () => {
      if (!resetAllowed(reset)) return;
      pendingReset = section.id;
      $("reset-description").textContent = t("panel.resetDescription", { section: t(section.title) });
      dialog.returnValue = "";
      dialog.showModal();
    });
    header.append(heading, reset);
    const content = make("div", "panel-scroll");
    content.tabIndex = 0;
    content.setAttribute("role", "group");
    content.setAttribute("aria-labelledby", tab.id);
    panel.append(header);
    if (section.id === "light") {
      edgePreview = make("div", "edge-preview");
      edgePreview.setAttribute("aria-hidden", "true");
      edgePreview.append(make("span"));
      panel.append(edgePreview);
    }
    panel.append(content);
    $("panels").append(panel);
    tabs.set(section.id, { tab, panel, content, reset });
  }
  activate(active);
}

function ambientArt(className = "scene-art"): HTMLElement {
  const art = make("span", `${className} ambient-art`);
  art.setAttribute("aria-hidden", "true");
  art.innerHTML = icon("light");
  ambientPreviews.push(art);
  return art;
}

function imageFor(src: string): HTMLImageElement {
  const image = make("img");
  image.src = src;
  image.alt = "";
  image.decoding = "async";
  return image;
}

function sceneArt(id: string | null): HTMLElement {
  if (id === AMBIENT_SCENE_ID) return ambientArt();
  const art = make("span", "scene-art");
  art.setAttribute("aria-hidden", "true");
  const live = id && SCENES[id]?.live;
  if (live) {
    const figure = imageFor(live.figure);
    const { x, y, h } = live.figureRect;
    figure.className = "scene-figure";
    Object.assign(figure.style, { left: `${x * 100}%`, top: `${y * 100}%`, blockSize: `${h * 100}%` });
    art.append(imageFor(live.backdrop), figure);
    art.dataset.scene = id;
  } else {
    ownPicture = art;
    art.classList.add("own-art");
    art.innerHTML = icon("scenes");
  }
  return art;
}

let ownArtFile: string | null = null;
async function paintOwnArt(config: Config): Promise<void> {
  const file = config.background?.kind === "image" ? config.background.file : null;
  if (file === ownArtFile) return;
  ownArtFile = file;
  ownPicture.innerHTML = icon("scenes");
  if (!file) return;
  const dir = await backgroundDir().catch(() => null);
  if (dir && file === ownArtFile) ownPicture.replaceChildren(imageFor(fileUrl(`${dir}/${file}`)));
}

function motionArt(id: string): HTMLElement {
  const art = make("span", "motion-art");
  art.dataset.motionPreview = id;
  art.setAttribute("aria-hidden", "true");
  const text = make("span", "motion-type");
  text.append(...(["panel.sampleFirst", "panel.sampleSecond", "panel.sampleThird"] as const)
    .map((key) => translated(make("span"), key)));
  art.append(text);
  return art;
}

function radioOptions(control: InputControl & { options: readonly Choice[] }, row: HTMLElement, label: HTMLElement, hint: HTMLElement) {
  const host = make("div", `choices ${control.kind}-choices`);
  host.setAttribute("role", "radiogroup");
  host.setAttribute("aria-labelledby", label.id);
  host.setAttribute("aria-describedby", hint.id);
  const radios = control.options.map((option, index) => {
    const item = make("label", "choice");
    if (control.kind === "scene") item.dataset.sceneChoice = option.value ?? "own";
    const radio = make("input");
    radio.type = "radio";
    radio.name = control.id;
    radio.value = option.value ?? "";
    radio.id = `control-${control.id}-${index}`;
    radio.addEventListener("change", () => choose(control, option.value));
    const name = make("span", "choice-name");
    if (typeof option.label === "string") translated(name, option.label);
    else name.textContent = optionLabel(option);
    item.append(radio);
    if (control.kind === "scene") item.append(sceneArt(option.value));
    if (control.kind === "motion") item.append(motionArt(option.value ?? ""));
    item.append(name);
    if (control.kind === "scene" || control.kind === "motion") {
      const check = make("span", "choice-check");
      check.innerHTML = icon("check");
      item.append(check);
    }
    host.append(item);
    return { radio, name, option };
  });
  row.append(host);
  return (value: Value) => {
    for (const { radio, name, option } of radios) {
      radio.checked = option.value === value;
      if (typeof option.label === "function") {
        const next = option.label();
        if (name.textContent !== next) name.textContent = next;
      }
    }
    if (control.kind === "motion") {
      for (const element of host.querySelectorAll<HTMLElement>("[data-motion-preview]")) {
        element.style.setProperty("--preview-speed", String(valueFor(`motionSpeed-${element.dataset.motionPreview}`) ?? 1));
      }
    }
  };
}

function formatValue(control: Extract<InputControl, { kind: "range" }>, value: number): string {
  if (control.unit === "percent") return new Intl.NumberFormat(locale(), { style: "percent", maximumFractionDigits: 1 }).format(value);
  const number = new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(value);
  const suffix = { ratio: "×", em: " em", px: " px", seconds: ` ${t("panel.seconds")}` };
  return number + (control.unit ? suffix[control.unit] : "");
}

function createInput(control: InputControl, row: HTMLElement, label: HTMLLabelElement, hint: HTMLElement): (value: Value) => void {
  if (control.kind === "scene" || control.kind === "motion" || control.kind === "segments") {
    return radioOptions(control, row, label, hint);
  }
  const id = `control-${control.id}`;
  label.htmlFor = id;
  const host = make("div", "field");
  row.append(host);
  if (control.kind === "picker") {
    host.append(actionButton(control, hint));
    return () => {};
  }
  if (control.kind === "select") {
    const select = make("select");
    select.id = id;
    select.setAttribute("aria-describedby", hint.id);
    for (const option of control.options) select.append(new Option(optionLabel(option), option.value ?? ""));
    select.addEventListener("change", () => choose(control, select.value || null));
    host.append(select);
    return (value) => {
      control.options.forEach((option, index) => { select.options[index].text = optionLabel(option); });
      select.value = String(value ?? "");
      if (select.selectedIndex === -1) select.selectedIndex = 0;
    };
  }

  const input = make("input");
  input.id = id;
  input.setAttribute("aria-describedby", hint.id);
  host.append(input);
  switch (control.kind) {
    case "toggle":
      input.type = "checkbox";
      input.setAttribute("role", "switch");
      input.addEventListener("change", () => choose(control, input.checked));
      return (value) => { input.checked = value === true; };
    case "range": {
      input.type = "range";
      input.min = String(control.min);
      input.max = String(control.max);
      input.step = String(control.step);
      const output = make("output", "range-value");
      output.htmlFor.add(id);
      output.setAttribute("aria-hidden", "true");
      host.before(output);
      input.addEventListener("input", () => choose(control, input.valueAsNumber, true));
      const commit = () => {
        if (draft.get(control.id)?.awaitingChange) choose(control, input.valueAsNumber);
      };
      input.addEventListener("change", commit);
      input.addEventListener("blur", commit);
      // A drag that ends at its starting value may have no native change event.
      input.addEventListener("pointerup", () => setTimeout(commit, 0));
      input.addEventListener("pointercancel", () => {
        if (!draft.get(control.id)?.awaitingChange) return;
        draft.delete(control.id);
        if (!draft.size && !saving.size) setStatus("idle", "panel.autosave");
        render();
        schedulePreview();
      });
      return (value) => {
        const numeric = Number(value);
        input.value = String(numeric);
        input.style.setProperty("--progress", `${100 * (numeric - control.min) / (control.max - control.min)}%`);
        output.value = formatValue(control, numeric);
        input.setAttribute("aria-valuetext", output.value);
      };
    }
    case "text":
      input.type = "text";
      input.maxLength = control.maxLength;
      input.autocomplete = "off";
      input.spellcheck = false;
      input.dataset.i18nAttr = `placeholder:${control.placeholder}`;
      input.addEventListener("input", () => choose(control, input.value, true));
      input.addEventListener("change", () => void flush());
      return (value) => {
        if (document.activeElement !== input) input.value = String(value ?? "");
      };
    case "colour": {
      input.type = "color";
      const code = make("span", "colour-code");
      host.prepend(code);
      input.addEventListener("input", () => choose(control, input.value, true));
      input.addEventListener("change", () => {
        if (control.commitOnChange) choose(control, input.value);
        else void flush();
      });
      const follow = translated(make("button", "button follow-colour"), "panel.cover");
      follow.type = "button";
      if (control.nullable) {
        follow.addEventListener("click", () => choose(control, valueFor(control.id) === null ? input.value : null));
        host.prepend(follow);
      }
      const swatches = control.swatches?.map((swatch) => {
        const button = make("button", "colour-swatch");
        button.type = "button";
        button.style.setProperty("--swatch", swatch.value);
        button.dataset.i18nAttr = `aria-label:${swatch.label};title:${swatch.label}`;
        button.addEventListener("click", () => choose(control, swatch.value));
        return { button, value: swatch.value };
      });
      if (swatches?.length) {
        const group = make("div", "colour-swatches");
        group.setAttribute("role", "group");
        group.setAttribute("aria-labelledby", label.id);
        group.append(...swatches.map(({ button }) => button));
        row.append(group);
      }
      return (value) => {
        const colour = String(value ?? control.pickerDefault ?? control.default);
        if (input.value !== colour) input.value = colour;
        code.textContent = value === null ? "" : colour.toUpperCase();
        follow.setAttribute("aria-pressed", String(value === null));
        for (const swatch of swatches ?? []) swatch.button.setAttribute("aria-pressed", String(swatch.value === value));
      };
    }
    default:
      return () => {};
  }
}

const ACTIONS: Record<ActionId, () => Promise<unknown>> = {
  async background() {
    const next = await pickBackground();
    if (next) setStatus("saved", "status.backgroundChanged");
  },
  edit: showEditor,
  async quit() {
    await flush();
    return quitApp();
  },
};

function actionButton(control: Extract<Control, { kind: "action" | "picker" }>, hint: HTMLElement): HTMLButtonElement {
  const button = make("button", control.kind === "picker" ? "button" : "icon-button action-button");
  button.id = `control-${control.id}`;
  button.type = "button";
  button.setAttribute("aria-describedby", hint.id);
  if (control.kind === "picker") translated(button, control.buttonLabel);
  else {
    button.setAttribute("aria-labelledby", `label-${control.id}`);
    button.innerHTML = icon("arrow");
  }
  button.addEventListener("click", () => {
    void ACTIONS[control.action]().catch((error: unknown) =>
      setStatus("error", control.action === "background" ? "status.backgroundFailed" : "status.openFailed", error));
  });
  return button;
}

function buildControl(control: Control): HTMLElement {
  const row = make("div", `setting setting-${control.kind}`);
  row.dataset.setting = control.id;
  const label = translated(make("label", "setting-label"), control.label);
  label.id = `label-${control.id}`;
  const hint = translated(make("p", "setting-hint"), control.hint);
  hint.id = `hint-${control.id}`;
  const copy = make("div", "setting-copy");
  copy.append(label, hint);
  row.append(copy);
  if (control.kind === "action") {
    const button = actionButton(control, hint);
    label.htmlFor = button.id;
    row.append(button);
    return row;
  }

  const reset = make("button", "icon-button reset-control");
  reset.type = "button";
  reset.innerHTML = icon("reset");
  reset.addEventListener("click", () => {
    if (resetAllowed(reset)) choose(control, control.default);
  });
  const update = createInput(control, row, label, hint);
  row.append(reset);
  inputs.set(control.id, { control, row, reset, render: update });
  return row;
}

function buildGroups(): void {
  const groups = Object.entries(GROUPS) as [GroupId, typeof GROUPS[GroupId]][];
  for (const section of ["lyrics", "widgets"] as const) {
    const links = make("nav", "group-links");
    links.dataset.i18nAttr = "aria-label:panel.jump";
    for (const [id, group] of groups.filter(([, group]) => group.section === section)) {
      const link = translated(make("button", "button"), group.label);
      link.type = "button";
      link.addEventListener("click", () => {
        const heading = $(`group-${id}`);
        heading.closest(".group")?.scrollIntoView({ block: "start", behavior: "instant" });
        heading.focus({ preventScroll: true });
      });
      links.append(link);
    }
    tabs.get(section)?.content.append(links);
  }
  for (const [id, group] of groups) {
    const shell = make("section", `group group-${id}`);
    const title = make("h2", "group-heading");
    title.id = `group-${id}`;
    title.tabIndex = -1;
    if (id === "edge") shell.id = "edge-light-settings";
    shell.setAttribute("aria-labelledby", title.id);
    if ("icon" in group) title.innerHTML = `<span class="group-icon">${icon(group.icon)}</span>`;
    title.append(translated(make("span"), group.label));
    shell.append(title);
    if (id === "ambient") shell.append(ambientArt("visual-preview ambient-settings-preview"));
    if (id === "nickname") {
      const holder = make("div", "visual-preview nickname-preview");
      holder.setAttribute("aria-hidden", "true");
      const name = make("div");
      holder.append(name);
      preview = new NicknameView(name);
      shell.append(holder);
    }
    if (id === "typography" || id === "focus") {
      const holder = make("div", `visual-preview ${id}-preview`);
      holder.setAttribute("aria-hidden", "true");
      if (id === "typography") {
        lyricPreview = holder;
        holder.append(translated(make("span"), "panel.lyricSample"), translated(make("span"), "panel.lyricSampleNext"));
      } else {
        focusPreview = holder;
        holder.append(translated(make("span", "sung"), "panel.focusSampleSung"), translated(make("span", "unsung"), "panel.focusSampleUnsung"));
      }
      shell.append(holder);
    }
    const controls = CONTROLS.filter((item) => item.group === id);
    if ("reset" in group) {
      const button = make("button", "icon-button reset-group");
      button.type = "button";
      button.innerHTML = icon("reset");
      const groupInputs = controls.filter((control): control is InputControl => control.kind !== "action");
      button.addEventListener("click", () => {
        if (resetAllowed(button)) resetInputs(groupInputs);
      });
      const header = make("div", "group-header");
      header.append(title, button);
      shell.prepend(header);
      groupResets.set(id, { button, controls: groupInputs });
    }
    for (const control of controls) shell.append(buildControl(control));
    tabs.get(group.section)?.content.append(shell);
  }
  const about = make("section", "group about");
  const heading = translated(make("h2", "group-heading"), "panel.about");
  heading.id = "about-heading";
  about.setAttribute("aria-labelledby", heading.id);
  const details = make("div", "about-details");
  const app = make("strong");
  app.textContent = "Orys Stage";
  const version = make("span", "app-version");
  version.id = "app-version";
  details.append(app, version, translated(make("p"), "panel.aboutHint"));
  about.append(heading, details);
  tabs.get("advanced")?.content.append(about);
}

function render(): void {
  if (!state) return;
  const saved = clampEdgeLight(state.config.edgeLight);
  const edgeLight = { ...saved, ...pendingPreview().edgeLight };
  edgeState = { ...state, config: { ...state.config, edgeLight } };
  for (const [id, { control, row, reset, render: draw }] of inputs) {
    const value = valueFor(id);
    row.hidden = control.visible?.(valueFor) === false;
    if (value !== undefined) draw(value);
    markReset(reset, value !== control.default);
    const label = t("panel.resetControl", { setting: t(control.label) });
    reset.setAttribute("aria-label", label);
    reset.title = label;
  }
  for (const [section, { reset }] of tabs) {
    markReset(reset, sectionInputs(section).some((control) => valueFor(control.id) !== control.default));
  }
  for (const [group, { button, controls }] of groupResets) {
    markReset(button, controls.some((control) => valueFor(control.id) !== control.default));
    const label = t("panel.resetGroup", { group: t(GROUPS[group].label) });
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  paintPreviews(state.config);
  edgePreview.toggleAttribute("data-lit", valueFor("edgeGlow") === true);
  const scene = typeof state.config.scene === "string" ? SCENES[state.config.scene] : undefined;
  const accent = (scene?.palette ?? FALLBACK_PALETTE).accent;
  const colour = edgeLight.colourMode === "custom" ? edgeLight.customColour : rgbCss(accent);
  const tail = edgeLight.colourMode === "coverShift" ? rgbCss(turnHue(accent, -38)) : colour;
  edgePreview.style.setProperty("--edge-colour", colour);
  edgePreview.style.setProperty("--edge-tail", tail);
  edgePreview.style.setProperty("--edge-width", `${edgeLight.width * 2}px`);
  edgePreview.style.setProperty("--edge-halo", `${edgeLight.softness * 7}px`);
  edgePreview.style.setProperty("--edge-length", `${edgeLight.length * 48}%`);
  void paintOwnArt(state.config);
}

let lastNicknamePreview = "";
function paintPreviews(config: Config): void {
  const settings = Object.fromEntries([...inputs.keys()].map((id) => [id, valueFor(id)]));
  const text = String(settings.nicknameText);
  const name = {
    text: text.trim() || t("nick.sample"), font: settings.nicknameFont as string | null,
    style: String(settings.nicknameStyle), colour: settings.nicknameColour as string | null,
    rect: config.nickname?.rect ?? { x: 0, y: 0, w: 1, h: 1 },
  };
  const nicknameAppearance = JSON.stringify(name);
  if (lastNicknamePreview !== nicknameAppearance) {
    lastNicknamePreview = nicknameAppearance;
    preview.set(name);
  }
  const previewConfig = {
    lyricAppearance: {
      scale: Number(settings.lyricScale), lineSpacing: Number(settings.lyricLineSpacing),
      letterSpacing: Number(settings.lyricLetterSpacing), weight: Number(settings.lyricWeight),
      alignment: settings.lyricAlignment as NonNullable<Config["lyricAppearance"]>["alignment"],
      colourMode: settings.lyricColourMode as NonNullable<Config["lyricAppearance"]>["colourMode"],
      colour: String(settings.lyricColour),
      accentMode: settings.lyricAccentMode as NonNullable<Config["lyricAppearance"]>["accentMode"],
      accent: String(settings.lyricAccent),
    },
    focusAppearance: {
      followCover: Boolean(settings.focusFollowCover), sungColour: String(settings.focusSungColour),
      unsungLevel: Number(settings.focusUnsungLevel), glowColour: String(settings.focusGlowColour),
      glowStrength: Number(settings.focusGlowStrength),
    },
  };
  const variables = lyricVariables(previewConfig);
  const scene = typeof settings.scene === "string" ? SCENES[settings.scene] : undefined;
  for (const sample of [lyricPreview, focusPreview]) {
    sample.style.setProperty("--lyric-scene", rgbCss((scene?.palette ?? FALLBACK_PALETTE).accent));
    applyVariables(sample, variables);
  }
  const ambient = ambientVariables({
    ...AMBIENT_DEFAULTS, blur: Number(settings.ambientBlur), scrim: Number(settings.ambientScrim),
  });
  for (const sample of ambientPreviews) applyVariables(sample, ambient);
  const font = settings.font as string | null;
  if (font !== lastPreviewFont) {
    lastPreviewFont = font;
    void applyFont(font, lyricPreview, "--preview-font").catch(() => {});
  }
}
let lastPreviewFont: string | null | undefined;

function resetInputs(controls: readonly InputControl[]): void {
  for (const control of controls) {
    if (valueFor(control.id) !== control.default) queueEdit(control, control.default);
  }
  setStatus("saving", "panel.saving");
  render();
  if (controls.some(isEdgeLightControl)) schedulePreview();
  void flush();
}

async function start(): Promise<void> {
  buildSections();
  buildGroups();
  applyI18n();
  dialog.addEventListener("close", () => {
    if (dialog.returnValue !== "confirm") return;
    resetInputs(sectionInputs(pendingReset));
  });
  const win = getCurrentWindow();
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    $("workspace").inert = true;
    void flush().then(() => {
      if (previewFrame !== undefined) cancelAnimationFrame(previewFrame);
      previewFrame = undefined;
      return sendPreview({});
    })
      .then(closeControl).catch((error: unknown) => {
        closing = false;
        $("workspace").inert = false;
        setStatus("error", "status.openFailed", error);
      });
  };
  $("minimize").addEventListener("click", () => void win.minimize());
  $("close").addEventListener("click", close);
  void win.onCloseRequested((event) => {
    event.preventDefault();
    close();
  }).catch((error: unknown) => console.warn("Could not register the window close handler", error));
  addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !dialog.open && !event.defaultPrevented
      && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) close();
  });
  const translateTitle = () => { document.title = `Orys Stage · ${t("panel.settings")}`; };
  onLangChange(() => { translateTitle(); render(); paintStatus(); });
  let latest: Config | undefined;
  let latestPause: boolean | undefined;
  await Promise.all([
    onConfigChanged((config) => { configRevision++; latest = config; receiveConfig(config); }),
    onManualPause((pause) => { latestPause = pause; if (state) { state.pause = pause; render(); } }),
  ]);
  const [config, autostart, pause] = await Promise.all([getConfig(), getAutostart(), getManualPause()]);
  state = { config: latest ?? config, autostart, pause: latestPause ?? pause };
  await startLanguage(state.config, false);
  translateTitle();
  render();
  $("workspace").inert = false;
  void getVersion().then((version) => { $("app-version").textContent = version; }, () => {});
}

void start().catch((error: unknown) => setStatus("error", "status.openFailed", error));
