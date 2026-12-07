import type { Config, ConfigPreview, Setting } from "./ipc";
import { currentLang, type Key } from "./i18n";
import { AMBIENT_DEFAULTS, FOCUS_DEFAULTS, LYRIC_DEFAULTS, MOTION_SPEED_DEFAULT, QUEUE_COUNT_DEFAULT } from "./scene/appearance";
import { clampEdgeLight, DEFAULT_EDGE_LIGHT, EDGE_LIGHT_OPTION_LABELS, EDGE_LIGHT_OPTIONS, PRESETS, RANGES,
  type EdgeLightSettings } from "./scene/edgeLightSettings";
import { fontLabel, LYRIC_FONTS } from "./scene/fonts";
import { DEFAULT_MOTION, isMotionStyle, MOTION_STYLES } from "./scene/motionStyle";
import { NICKNAME_STYLES, nicknameColour } from "./scene/nickname";
import { AMBIENT_SCENE_ID, SCENES } from "./scenes/scenes";

export const SECTIONS = [
  { id: "scenes", title: "panel.scenes", hint: "panel.scenesHint" },
  { id: "lyrics", title: "lyrics.title", hint: "panel.lyricsHint" },
  { id: "light", title: "panel.light", hint: "panel.lightHint" },
  { id: "widgets", title: "panel.widgets", hint: "panel.widgetsHint" },
  { id: "display", title: "screen.title", hint: "panel.displayHint" },
  { id: "advanced", title: "panel.advanced", hint: "panel.advancedHint" },
] as const satisfies readonly { id: string; title: Key; hint: Key }[];

export type SectionId = typeof SECTIONS[number]["id"];

const EDGE_LIGHT_GROUPS = {
  edgePreset: { section: "light", label: "panel.edgePresets", reset: true },
  edgeMotion: { section: "light", label: "panel.edgeMotion", reset: true },
  edgeShape: { section: "light", label: "panel.edgeShape", reset: true },
  edgeColour: { section: "light", label: "panel.edgeColour", reset: true },
  edgePerformance: { section: "light", label: "panel.edgePerformance", reset: true },
} as const;

export const GROUPS = {
  gallery: { section: "scenes", label: "panel.gallery" },
  ambient: { section: "scenes", label: "sceneName.ambient", icon: "light" },
  typography: { section: "lyrics", label: "panel.typography", icon: "lyrics" },
  motion: { section: "lyrics", label: "lyrics.motion", icon: "motion" },
  focus: { section: "lyrics", label: "motion.focus", icon: "focus" },
  edge: { section: "light", label: "screen.edgeGlow", icon: "light" },
  ...EDGE_LIGHT_GROUPS,
  clock: { section: "widgets", label: "screen.clock", icon: "clock" },
  nickname: { section: "widgets", label: "nick.title", icon: "nickname" },
  queue: { section: "widgets", label: "queue.title", icon: "queue" },
  desktop: { section: "display", label: "panel.desktop", icon: "display" },
  app: { section: "advanced", label: "app.title", icon: "advanced" },
} as const satisfies Record<string, { section: SectionId; label: Key; icon?: string; reset?: true }>;

export type GroupId = keyof typeof GROUPS;
type EdgeGroupId = keyof typeof EDGE_LIGHT_GROUPS;
export const isEdgeLightControl = ({ group }: { group: GroupId }) => Object.hasOwn(EDGE_LIGHT_GROUPS, group);
export type Value = string | number | boolean | null;
export type SessionKey = "autostart" | "pause";
export type ActionId = "background" | "edit" | "quit";
export interface ControlState {
  config: Config;
  autostart: boolean;
  pause: boolean;
}
export interface Choice {
  value: string | null;
  label: Key | (() => string);
}
interface Base {
  id: string;
  group: GroupId;
  label: Key;
  hint: Key;
  visible?: (value: (id: string) => Value | undefined) => boolean;
}
type Bound<V extends Value> = {
  default: V;
  read: (state: ControlState) => V;
  /** Continuous input can preview in memory before saving. */
  preview?: (patch: ConfigPreview, value: V) => void;
} & (
  | { target: V extends boolean ? SessionKey : never; setting?: never }
  | { target?: never; setting: (value: V) => Setting }
);
interface Range extends Base {
  kind: "range";
  min: number;
  max: number;
  step: number;
  unit?: "ratio" | "percent" | "em" | "px" | "seconds";
}
type ValueFor<C> = C extends { kind: "range" } ? number : C extends { kind: "toggle" } ? boolean : string | null;
type InputShape = Range
  | (Base & { kind: "toggle" })
  | (Base & { kind: "picker"; action: ActionId; buttonLabel: Key })
  | (Base & { kind: "colour"; nullable?: boolean; pickerDefault?: string; commitOnChange?: true; swatches?: readonly { value: string; label: Key }[] })
  | (Base & { kind: "text"; maxLength: number; placeholder: Key })
  | (Base & { kind: "select" | "segments" | "scene" | "motion"; options: readonly Choice[] });
type Bind<C> = C extends InputShape ? C & Bound<ValueFor<C>> : never;
export type InputControl = Bind<InputShape>;
export type Control = InputControl | (Base & { kind: "action"; action: ActionId });

const choice = (value: string | null, label: Choice["label"]): Choice => ({ value, label });
const fontChoices = (label: Key) => [
  choice(null, label), ...LYRIC_FONTS.map((font) => choice(font.id, () => fontLabel(font))),
];
const sceneChoices = [
  ...Object.values(SCENES).map(({ id }) => choice(id, `sceneName.${id}` as Key)),
  choice(AMBIENT_SCENE_ID, "sceneName.ambient"),
  choice(null, "scene.own"),
];
const validScene = (id?: string | null) => id && (id === AMBIENT_SCENE_ID || Object.hasOwn(SCENES, id)) ? id : null;

const fromConfig = <V extends Value>(get: (config: Config) => V) => ({ config }: ControlState) => get(config);
const previewField = <
  Group extends Exclude<keyof ConfigPreview, "queueCount">,
  Field extends keyof NonNullable<ConfigPreview[Group]>,
>(group: Group, field: Field) =>
  (patch: ConfigPreview, value: NonNullable<ConfigPreview[Group]>[Field]) => {
    patch[group] = { ...patch[group], [field]: value };
  };

const lyric = <K extends keyof typeof LYRIC_DEFAULTS>(key: K) =>
  fromConfig((cfg) => cfg.lyricAppearance?.[key] ?? LYRIC_DEFAULTS[key]);
const focus = <K extends keyof typeof FOCUS_DEFAULTS>(key: K) =>
  fromConfig((cfg) => cfg.focusAppearance?.[key] ?? FOCUS_DEFAULTS[key]);
const ambient = <K extends keyof typeof AMBIENT_DEFAULTS>(key: K) =>
  fromConfig((cfg) => cfg.ambientAppearance?.[key] ?? AMBIENT_DEFAULTS[key]);

function edgeBinding<K extends keyof EdgeLightSettings, V extends Value>(
  key: K, group: EdgeGroupId, toControl: (value: EdgeLightSettings[K]) => NoInfer<V>,
  toPatch: (value: V) => Partial<EdgeLightSettings>,
) {
  return {
    id: `edgeLight-${key}`, group,
    label: `edgeLight.${key}.label` as const,
    hint: `edgeLight.${key}.hint` as const,
    default: toControl(DEFAULT_EDGE_LIGHT[key]),
    read: fromConfig((cfg) => toControl(clampEdgeLight(cfg.edgeLight)[key])),
    setting: (value: V): Setting => ({ key: "edgeLight", value: toPatch(value) }),
    preview: (patch: ConfigPreview, value: V) => {
      patch.edgeLight = { ...patch.edgeLight, ...toPatch(value) };
    },
  };
}

const edgeField = <K extends keyof EdgeLightSettings>(key: K, value: unknown) =>
  ({ [key]: clampEdgeLight({ [key]: value })[key], preset: "custom" } as const);

function edgeRange(key: keyof typeof RANGES, group: EdgeGroupId) {
  return {
    kind: "range", ...RANGES[key], unit: "percent",
    ...edgeBinding(key, group, Number, (value: number) => edgeField(key, value)),
  } as const;
}

function edgeSegments<K extends "idle" | "colourMode" | "lapBars" | "fpsCap">(
  key: K, group: EdgeGroupId, options: readonly Choice[],
) {
  const numeric = typeof DEFAULT_EDGE_LIGHT[key] === "number";
  return {
    kind: "segments", options,
    ...edgeBinding(key, group, String, (value: string | null) => edgeField(key, numeric ? Number(value) : value)),
  } as const;
}

const numericChoices = (values: readonly number[]) => values.map((value) => choice(String(value), () => String(value)));

/**
 * Add a row by supplying its group, widget kind, labels, default, config read,
 * and IPC setting here. Use preview for continuous input
 * when the wallpaper supports a transient config field. The renderer handles
 * labels, hints, focus, live values, debounced saves and both kinds of reset.
 */
export const CONTROLS: readonly Control[] = [
  { id: "scene", group: "gallery", kind: "scene", label: "panel.sceneChoice", hint: "panel.sceneChoiceHint",
    options: sceneChoices, default: null, read: fromConfig((cfg) => validScene(cfg.scene)), setting: (value) => ({ key: "scene", value }) },
  { id: "background", group: "gallery", kind: "picker", label: "screen.background", hint: "panel.backgroundHint",
    action: "background", buttonLabel: "panel.chooseBackground", default: null, read: fromConfig((cfg) => cfg.background?.file ?? null),
    setting: () => ({ key: "clearBackground", value: null }) },
  { id: "ambientBlur", group: "ambient", kind: "range", label: "panel.blur", hint: "panel.blurHint",
    default: AMBIENT_DEFAULTS.blur, min: 0, max: 100, step: 1, unit: "px", read: ambient("blur"), preview: previewField("ambientAppearance", "blur"), setting: (value) => ({ key: "ambientBlur", value }) },
  { id: "ambientScrim", group: "ambient", kind: "range", label: "panel.scrim", hint: "panel.scrimHint",
    default: AMBIENT_DEFAULTS.scrim, min: 0, max: 1, step: 0.01, unit: "percent", read: ambient("scrim"), preview: previewField("ambientAppearance", "scrim"), setting: (value) => ({ key: "ambientScrim", value }) },
  { id: "ambientIntro", group: "ambient", kind: "toggle", label: "panel.intro", hint: "panel.introHint",
    default: AMBIENT_DEFAULTS.intro, read: ambient("intro"), setting: (value) => ({ key: "ambientIntro", value }) },
  { id: "ambientHold", group: "ambient", kind: "range", label: "panel.hold", hint: "panel.holdHint",
    default: AMBIENT_DEFAULTS.hold, min: 0, max: 12, step: 0.25, unit: "seconds", read: ambient("hold"), preview: previewField("ambientAppearance", "hold"), setting: (value) => ({ key: "ambientHold", value }) },

  { id: "font", group: "typography", kind: "select", label: "lyrics.font", hint: "panel.fontHint",
    options: fontChoices("font.default"), default: null, read: fromConfig((cfg) => cfg.font ?? null), setting: (value) => ({ key: "font", value }) },
  { id: "lyricScale", group: "typography", kind: "range", label: "panel.scale", hint: "panel.scaleHint",
    default: LYRIC_DEFAULTS.scale, min: 0.6, max: 1.6, step: 0.01, unit: "percent", read: lyric("scale"), preview: previewField("lyricAppearance", "scale"), setting: (value) => ({ key: "lyricScale", value }) },
  { id: "lyricLineSpacing", group: "typography", kind: "range", label: "panel.lineSpacing", hint: "panel.lineSpacingHint",
    default: LYRIC_DEFAULTS.lineSpacing, min: 0.75, max: 1.75, step: 0.01, unit: "ratio", read: lyric("lineSpacing"), preview: previewField("lyricAppearance", "lineSpacing"), setting: (value) => ({ key: "lyricLineSpacing", value }) },
  { id: "lyricLetterSpacing", group: "typography", kind: "range", label: "panel.letterSpacing", hint: "panel.letterSpacingHint",
    default: LYRIC_DEFAULTS.letterSpacing, min: -0.08, max: 0.16, step: 0.01, unit: "em", read: lyric("letterSpacing"), preview: previewField("lyricAppearance", "letterSpacing"), setting: (value) => ({ key: "lyricLetterSpacing", value }) },
  { id: "lyricWeight", group: "typography", kind: "range", label: "panel.weight", hint: "panel.weightHint",
    default: LYRIC_DEFAULTS.weight, min: 100, max: 900, step: 50, read: lyric("weight"), preview: previewField("lyricAppearance", "weight"), setting: (value) => ({ key: "lyricWeight", value }) },
  { id: "lyricAlignment", group: "typography", kind: "segments", label: "panel.alignment", hint: "panel.alignmentHint",
    options: [choice("left", "panel.left"), choice("center", "panel.center"), choice("right", "panel.right")],
    default: LYRIC_DEFAULTS.alignment, read: lyric("alignment"), setting: (value) => ({ key: "lyricAlignment", value: value as typeof LYRIC_DEFAULTS.alignment | "left" | "right" }) },
  { id: "lyricColourMode", group: "typography", kind: "segments", label: "panel.textColour", hint: "panel.textColourHint",
    options: [choice("auto", "panel.cover"), choice("scene", "scene.title"), choice("custom", "panel.custom")],
    default: LYRIC_DEFAULTS.colourMode, read: lyric("colourMode"), setting: (value) => ({ key: "lyricColourMode", value: value as "auto" | "scene" | "custom" }) },
  { id: "lyricColour", group: "typography", kind: "colour", label: "panel.customText", hint: "panel.customTextHint",
    visible: (value) => value("lyricColourMode") === "custom", default: LYRIC_DEFAULTS.colour,
    read: lyric("colour"), preview: (patch, value) => previewField("lyricAppearance", "colour")(patch, value ?? LYRIC_DEFAULTS.colour), setting: (value) => ({ key: "lyricColour", value: value ?? LYRIC_DEFAULTS.colour }) },
  { id: "lyricAccentMode", group: "typography", kind: "segments", label: "panel.accent", hint: "panel.accentHint",
    options: [choice("auto", "panel.cover"), choice("custom", "panel.custom")],
    default: LYRIC_DEFAULTS.accentMode, read: lyric("accentMode"), setting: (value) => ({ key: "lyricAccentMode", value: value as "auto" | "custom" }) },
  { id: "lyricAccent", group: "typography", kind: "colour", label: "panel.customAccent", hint: "panel.customAccentHint",
    visible: (value) => value("lyricAccentMode") === "custom", default: LYRIC_DEFAULTS.accent,
    read: lyric("accent"), preview: (patch, value) => previewField("lyricAppearance", "accent")(patch, value ?? LYRIC_DEFAULTS.accent), setting: (value) => ({ key: "lyricAccent", value: value ?? LYRIC_DEFAULTS.accent }) },

  { id: "motion", group: "motion", kind: "motion", label: "panel.motionChoice", hint: "panel.motionChoiceHint",
    options: MOTION_STYLES.map((id) => choice(id, `motion.${id}`)), default: DEFAULT_MOTION,
    read: fromConfig((cfg) => isMotionStyle(cfg.motion) ? cfg.motion : DEFAULT_MOTION), setting: (value) => ({ key: "motion", value }) },
  ...MOTION_STYLES.map((style): InputControl => ({
    id: `motionSpeed-${style}`, group: "motion", kind: "range", label: "panel.speed", hint: "panel.speedHint",
    min: 0.5, max: 2, step: 0.05, unit: "ratio", default: MOTION_SPEED_DEFAULT,
    visible: (value) => value("motion") === style, read: fromConfig((cfg) => cfg.motionSpeed?.[style] ?? MOTION_SPEED_DEFAULT),
    preview: previewField("motionSpeed", style), setting: (speed) => ({ key: "motionSpeed", value: { style, speed } }),
  })),
  { id: "focusFollowCover", group: "focus", kind: "toggle", label: "panel.focusFollow", hint: "panel.focusFollowHint",
    default: FOCUS_DEFAULTS.followCover, read: focus("followCover"), setting: (value) => ({ key: "focusFollowCover", value }) },
  { id: "focusSungColour", group: "focus", kind: "colour", label: "panel.sung", hint: "panel.sungHint",
    visible: (value) => value("focusFollowCover") === false, default: FOCUS_DEFAULTS.sungColour, read: focus("sungColour"),
    preview: (patch, value) => previewField("focusAppearance", "sungColour")(patch, value ?? FOCUS_DEFAULTS.sungColour),
    setting: (value) => ({ key: "focusSungColour", value: value ?? FOCUS_DEFAULTS.sungColour }) },
  { id: "focusUnsungLevel", group: "focus", kind: "range", label: "panel.unsung", hint: "panel.unsungHint",
    default: FOCUS_DEFAULTS.unsungLevel, min: 0, max: 1, step: 0.01, unit: "percent", read: focus("unsungLevel"), preview: previewField("focusAppearance", "unsungLevel"), setting: (value) => ({ key: "focusUnsungLevel", value }) },
  { id: "focusGlowColour", group: "focus", kind: "colour", label: "panel.focusGlow", hint: "panel.focusGlowHint",
    visible: (value) => value("focusFollowCover") === false, default: FOCUS_DEFAULTS.glowColour, read: focus("glowColour"),
    preview: (patch, value) => previewField("focusAppearance", "glowColour")(patch, value ?? FOCUS_DEFAULTS.glowColour),
    setting: (value) => ({ key: "focusGlowColour", value: value ?? FOCUS_DEFAULTS.glowColour }) },
  { id: "focusGlowStrength", group: "focus", kind: "range", label: "panel.glowStrength", hint: "panel.glowStrengthHint",
    default: FOCUS_DEFAULTS.glowStrength, min: 0, max: 1, step: 0.01, unit: "percent", read: focus("glowStrength"), preview: previewField("focusAppearance", "glowStrength"), setting: (value) => ({ key: "focusGlowStrength", value }) },

  { id: "edgeGlow", group: "edge", kind: "toggle", label: "panel.edgeEnabled", hint: "screen.edgeGlowNote",
    default: true, read: fromConfig((cfg) => cfg.edgeGlow ?? true), setting: (value) => ({ key: "edgeGlow", value }) },
  { kind: "segments", options: EDGE_LIGHT_OPTIONS.preset.map((id) => choice(id, () => EDGE_LIGHT_OPTION_LABELS[currentLang()].preset[id])),
    ...edgeBinding("preset", "edgePreset", String, (value: string | null) => {
      const preset = clampEdgeLight({ preset: value }).preset;
      return preset === "custom" ? { preset } : PRESETS[preset];
    }) },
  edgeRange("reactivity", "edgeMotion"),
  edgeRange("smoothness", "edgeMotion"),
  edgeRange("speed", "edgeMotion"),
  { kind: "toggle", ...edgeBinding("tempoLock", "edgeMotion", Boolean, (value: boolean) => edgeField("tempoLock", value)) },
  edgeSegments("lapBars", "edgeMotion", numericChoices(EDGE_LIGHT_OPTIONS.lapBars)),
  edgeRange("burst", "edgeMotion"),
  edgeRange("softness", "edgeShape"),
  edgeRange("length", "edgeShape"),
  edgeRange("width", "edgeShape"),
  edgeRange("innerGlow", "edgeShape"),
  edgeRange("cornerRadius", "edgeShape"),
  edgeSegments("colourMode", "edgeColour", EDGE_LIGHT_OPTIONS.colourMode.map((id) =>
    choice(id, () => EDGE_LIGHT_OPTION_LABELS[currentLang()].colourMode[id]))),
  { kind: "colour", commitOnChange: true,
    ...edgeBinding("customColour", "edgeColour", String, (value: string | null) => edgeField("customColour", value)) },
  edgeSegments("idle", "edgePerformance", EDGE_LIGHT_OPTIONS.idle.map((id) =>
    choice(id, () => EDGE_LIGHT_OPTION_LABELS[currentLang()].idle[id]))),
  edgeSegments("fpsCap", "edgePerformance", numericChoices(EDGE_LIGHT_OPTIONS.fpsCap)),

  { id: "clockEnabled", group: "clock", kind: "toggle", label: "panel.clockEnabled", hint: "screen.clockNote",
    default: false, read: fromConfig((cfg) => cfg.clock?.enabled ?? false), setting: (value) => ({ key: "clockEnabled", value }) },
  { id: "nicknameText", group: "nickname", kind: "text", label: "nick.text", hint: "panel.nickTextHint", placeholder: "nick.placeholder",
    maxLength: 40, default: "", read: fromConfig((cfg) => cfg.nickname?.text ?? ""), preview: (patch, value) => previewField("nickname", "text")(patch, value ?? ""),
    setting: (value) => ({ key: "nicknameText", value: value ?? "" }) },
  { id: "nicknameFont", group: "nickname", kind: "select", label: "nick.font", hint: "panel.nickFontHint",
    options: fontChoices("font.defaultSegoe"), default: null, read: fromConfig((cfg) => cfg.nickname?.font ?? null), setting: (value) => ({ key: "nicknameFont", value }) },
  { id: "nicknameStyle", group: "nickname", kind: "segments", label: "nick.style", hint: "panel.nickStyleHint",
    options: NICKNAME_STYLES.map((id) => choice(id, `style.${id}`)), default: "glow",
    read: fromConfig((cfg) => cfg.nickname?.style ?? "glow"), setting: (value) => ({ key: "nicknameStyle", value: value ?? "glow" }) },
  { id: "nicknameColour", group: "nickname", kind: "colour", label: "nick.colour", hint: "panel.nickColourHint", nullable: true,
    pickerDefault: "#f5f1e8",
    swatches: [
      { value: "#f5f1e8", label: "colour.white" }, { value: "#ff4d6d", label: "colour.red" },
      { value: "#ffb347", label: "colour.amber" }, { value: "#7cf2c8", label: "colour.mint" },
      { value: "#7aa7ff", label: "colour.sky" }, { value: "#c58bff", label: "colour.lavender" },
    ],
    default: null, read: fromConfig((cfg) => nicknameColour(cfg.nickname?.colour)),
    preview: previewField("nickname", "colour"), setting: (value) => ({ key: "nicknameColour", value }) },
  { id: "queue", group: "queue", kind: "toggle", label: "screen.queue", hint: "panel.queueHint",
    default: true, read: fromConfig((cfg) => cfg.queue ?? true), setting: (value) => ({ key: "queue", value }) },
  { id: "queueCount", group: "queue", kind: "range", label: "panel.queueCount", hint: "panel.queueCountHint",
    default: QUEUE_COUNT_DEFAULT, min: 1, max: 5, step: 1, read: fromConfig((cfg) => cfg.queueCount ?? QUEUE_COUNT_DEFAULT),
    preview: (patch, value) => { patch.queueCount = value; }, setting: (value) => ({ key: "queueCount", value }) },
  { id: "queueCovers", group: "queue", kind: "toggle", label: "screen.queueCovers", hint: "screen.queueCoversNote",
    default: true, read: fromConfig((cfg) => cfg.queueCovers ?? true), setting: (value) => ({ key: "queueCovers", value }) },

  { id: "fullscreen", group: "desktop", kind: "toggle", label: "screen.fullscreen", hint: "screen.fullscreenNote",
    default: false, read: fromConfig((cfg) => cfg.fullscreen ?? false), setting: (value) => ({ key: "fullscreen", value }) },
  { id: "pause", group: "desktop", kind: "toggle", label: "app.pause", hint: "panel.pauseHint",
    default: false, read: (state) => state.pause, target: "pause" },
  { id: "edit", group: "desktop", kind: "action", label: "screen.edit", hint: "panel.editHint", action: "edit" },
  { id: "language", group: "app", kind: "segments", label: "app.language", hint: "panel.languageHint",
    options: [choice(null, "lang.auto"), choice("tr", "lang.tr"), choice("en", "lang.en")],
    default: null, read: fromConfig((cfg) => cfg.language ?? null), setting: (value) => ({ key: "language", value }) },
  { id: "autostart", group: "app", kind: "toggle", label: "app.autostart", hint: "panel.autostartHint",
    default: false, read: (state) => state.autostart, target: "autostart" },
  { id: "quit", group: "app", kind: "action", label: "app.quit", hint: "panel.quitHint", action: "quit" },
];

export function sectionInputs(section: SectionId): InputControl[] {
  return CONTROLS.filter((control): control is InputControl =>
    control.kind !== "action" && GROUPS[control.group].section === section);
}

export function settingFor(control: InputControl, value: Value = control.default): Setting | undefined {
  if (control.kind === "range" && typeof value === "number") return control.setting?.(value);
  if (control.kind === "toggle" && typeof value === "boolean") return control.setting?.(value);
  if (control.kind !== "range" && control.kind !== "toggle" && (typeof value === "string" || value === null)) {
    return control.setting?.(value);
  }
  return undefined;
}

export function addPreview(patch: ConfigPreview, control: InputControl, value: Value): void {
  if (control.kind === "range" && typeof value === "number") control.preview?.(patch, value);
  else if (control.kind === "toggle" && typeof value === "boolean") control.preview?.(patch, value);
  else if (control.kind !== "range" && control.kind !== "toggle" && (typeof value === "string" || value === null)) {
    control.preview?.(patch, value);
  }
}
