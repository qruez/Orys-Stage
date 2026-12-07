export const EDGE_LIGHT_OPTIONS = {
  preset: ["custom", "calm", "club", "cinematic", "reactive", "glass"],
  tempoLock: [false, true],
  lapBars: [1, 2, 4, 8],
  idle: ["hairline", "off"],
  colourMode: ["coverShift", "cover", "custom"],
  fpsCap: [30, 60],
} as const;

type Option<K extends keyof typeof EDGE_LIGHT_OPTIONS> = typeof EDGE_LIGHT_OPTIONS[K][number];
export type EdgeLightPreset = Exclude<Option<"preset">, "custom">;

export interface EdgeLightSettings {
  preset: Option<"preset">;
  reactivity: number;
  smoothness: number;
  softness: number;
  length: number;
  width: number;
  speed: number;
  tempoLock: boolean;
  lapBars: Option<"lapBars">;
  burst: number;
  idle: Option<"idle">;
  colourMode: Option<"colourMode">;
  customColour: string;
  innerGlow: number;
  cornerRadius: number;
  fpsCap: Option<"fpsCap">;
}

/** Multipliers are relative to the original light. Radius is a fraction of the shorter axis. */
export const RANGES = {
  reactivity: { min: 0, max: 1.5, step: 0.05 },
  smoothness: { min: 0.5, max: 2.5, step: 0.05 },
  softness: { min: 0.6, max: 1.6, step: 0.05 },
  length: { min: 0.5, max: 1.8, step: 0.05 },
  width: { min: 0.5, max: 1.6, step: 0.05 },
  speed: { min: 0.25, max: 2, step: 0.05 },
  burst: { min: 0, max: 1, step: 0.05 },
  innerGlow: { min: 0, max: 1, step: 0.05 },
  cornerRadius: { min: 0, max: 0.12, step: 0.005 },
} as const;

export const DEFAULT_EDGE_LIGHT: Readonly<EdgeLightSettings> = Object.freeze({
  preset: "custom",
  reactivity: 1,
  smoothness: 1,
  softness: 1,
  length: 1,
  width: 1,
  speed: 1,
  tempoLock: false,
  lapBars: 4,
  burst: 1,
  idle: "hairline",
  colourMode: "coverShift",
  customColour: "#ecb24a",
  innerGlow: 1,
  cornerRadius: 0.04,
  fpsCap: 60,
});

/** Sanitize a settings snapshot. Missing or invalid fields use the baseline values. */
export function clampEdgeLight(raw: unknown): EdgeLightSettings {
  const result = { ...DEFAULT_EDGE_LIGHT };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;

  const record = raw as Record<string, unknown>;
  const read = (key: keyof EdgeLightSettings) => Object.hasOwn(record, key) ? record[key] : undefined;
  for (const key of Object.keys(RANGES) as (keyof typeof RANGES)[]) {
    const value = read(key);
    const { min, max } = RANGES[key];
    if (typeof value === "number" && Number.isFinite(value)) result[key] = Math.min(max, Math.max(min, value));
  }

  const option = <K extends keyof typeof EDGE_LIGHT_OPTIONS>(key: K): EdgeLightSettings[K] => {
    const value = read(key);
    return (EDGE_LIGHT_OPTIONS[key] as readonly unknown[]).includes(value)
      ? value as EdgeLightSettings[K]
      : DEFAULT_EDGE_LIGHT[key];
  };
  result.preset = option("preset");
  result.tempoLock = option("tempoLock");
  result.lapBars = option("lapBars");
  result.idle = option("idle");
  result.colourMode = option("colourMode");
  result.fpsCap = option("fpsCap");
  const colour = read("customColour");
  if (typeof colour === "string" && colour.length === 7 && /^#[\da-f]{6}$/i.test(colour)) {
    result.customColour = colour.toLowerCase();
  }
  return result;
}

function preset(id: EdgeLightPreset, patch: Partial<EdgeLightSettings>): Readonly<EdgeLightSettings> {
  return Object.freeze(clampEdgeLight({ ...patch, preset: id }));
}

export const PRESETS: Readonly<Record<EdgeLightPreset, Readonly<EdgeLightSettings>>> = Object.freeze({
  calm: preset("calm", {
    reactivity: 0.45, speed: 0.55, smoothness: 1.8, softness: 1.15, burst: 0.35,
    innerGlow: 0.6, cornerRadius: 0.1, fpsCap: 30,
  }),
  club: preset("club", {
    reactivity: 1.5, speed: 1.35, smoothness: 0.65, softness: 0.85, width: 1.15,
    tempoLock: true, lapBars: 2, burst: 1, cornerRadius: 0.04,
  }),
  cinematic: preset("cinematic", {
    reactivity: 0.9, speed: 0.75, smoothness: 1.5, softness: 1.25, length: 1.35,
    tempoLock: true, lapBars: 8, burst: 0.85, cornerRadius: 0.12,
  }),
  reactive: preset("reactive", {
    reactivity: 1.5, speed: 1.2, smoothness: 0.5, softness: 0.95, length: 1.1,
    tempoLock: true, burst: 1, cornerRadius: 0.06,
  }),
  glass: preset("glass", {
    reactivity: 0.7, speed: 0.75, smoothness: 1.45, softness: 1.6, length: 1.2,
    width: 0.9, burst: 0.65, innerGlow: 0.65, cornerRadius: 0.12,
  }),
});

export const EDGE_LIGHT_LABELS = {
  en: {
    preset: "Preset", reactivity: "Reactivity", smoothness: "Inertia", softness: "Softness",
    length: "Line length", width: "Line width", speed: "Speed", tempoLock: "Lock to tempo",
    lapBars: "Bars per lap", burst: "Burst strength", idle: "Idle", colourMode: "Colour mode",
    customColour: "Custom colour", innerGlow: "Inner reaction", cornerRadius: "Corner roundness",
    fpsCap: "Frame rate cap",
  },
  tr: {
    preset: "Ön ayar", reactivity: "Müziğe tepki", smoothness: "Atalet", softness: "Yumuşaklık",
    length: "Işık uzunluğu", width: "Işık kalınlığı", speed: "Hız", tempoLock: "Tempoya kilitle",
    lapBars: "Tur başına ölçü", burst: "Patlama gücü", idle: "Bekleme", colourMode: "Renk modu",
    customColour: "Özel renk", innerGlow: "İç alan tepkisi", cornerRadius: "Köşe yuvarlaklığı",
    fpsCap: "Kare hızı sınırı",
  },
} satisfies Record<"en" | "tr", Record<keyof EdgeLightSettings, string>>;

export const EDGE_LIGHT_OPTION_LABELS = {
  en: {
    preset: { custom: "Custom", calm: "Calm", club: "Club", cinematic: "Cinematic", reactive: "Reactive", glass: "Glass" },
    idle: { hairline: "Hairline", off: "Off" },
    colourMode: { coverShift: "Cover with hue shift", cover: "Cover", custom: "Custom" },
  },
  tr: {
    preset: { custom: "Özel", calm: "Sakin", club: "Kulüp", cinematic: "Sinematik", reactive: "Tepkisel", glass: "Cam" },
    idle: { hairline: "İnce çizgi", off: "Kapalı" },
    colourMode: { coverShift: "Kapak ve ton geçişi", cover: "Kapak", custom: "Özel" },
  },
} satisfies Record<"en" | "tr", {
  [K in "preset" | "idle" | "colourMode"]: Record<Option<K>, string>;
}>;

export const EDGE_LIGHT_HINTS = {
  en: {
    preset: "Apply a preset or choose Custom to keep the current values.",
    reactivity: "Sets how much the light responds to changes in the music.",
    smoothness: "Higher values ease changes in motion and intensity.",
    softness: "Spreads the halo around the bright core.",
    length: "Changes how much of the screen edge the moving light covers.",
    width: "Changes the thickness of the bright core.",
    speed: "Sets the travel speed when the light is moving freely.",
    tempoLock: "Match the light’s laps to the detected beat.",
    lapBars: "Number of measures in a full lap when tempo lock is on.",
    burst: "Controls the strength of the glow on strong beats.",
    idle: "Show a still line or hide the light when music stops.",
    colourMode: "Use the cover accent, shift its hue along the light, or pick a colour.",
    customColour: "Used when the colour mode is set to Custom.",
    innerGlow: "Sets how much the interior reacts to the music.",
    cornerRadius: "Changes the radius as a percentage of the screen’s shorter side.",
    fpsCap: "The maximum frames per second. 30 uses fewer resources.",
  },
  tr: {
    preset: "Bir ön ayar uygula veya mevcut değerleri korumak için Özel’i seç.",
    reactivity: "Işığın müzikteki değişimlere ne kadar tepki vereceğini ayarlar.",
    smoothness: "Yüksek değerler hareket ve parlaklık geçişlerini yumuşatır.",
    softness: "Parlak çizginin çevresindeki haleyi genişletir.",
    length: "Hareket eden ışığın ekran kenarında kapladığı alanı değiştirir.",
    width: "Parlak çizginin kalınlığını değiştirir.",
    speed: "Işık serbest hareket ederken ilerleme hızını ayarlar.",
    tempoLock: "Işığın turlarını algılanan vuruşlara uyarlar.",
    lapBars: "Tempo kilidi açıkken bir turun kaç ölçü süreceğini ayarlar.",
    burst: "Güçlü vuruşlardaki parlamanın şiddetini ayarlar.",
    idle: "Müzik durduğunda sabit bir çizgi gösterir veya ışığı gizler.",
    colourMode: "Kapak rengini kullan, ışık boyunca tonunu değiştir veya bir renk seç.",
    customColour: "Renk modu Özel olduğunda kullanılır.",
    innerGlow: "Ekranın iç kısmının müziğe ne kadar tepki vereceğini ayarlar.",
    cornerRadius: "Köşe yarıçapını ekranın kısa kenarının yüzdesi olarak değiştirir.",
    fpsCap: "Saniyedeki en yüksek kare sayısı. 30 daha az kaynak kullanır.",
  },
} satisfies Record<"en" | "tr", Record<keyof EdgeLightSettings, string>>;
