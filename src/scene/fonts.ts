/**
 * Lyric fonts the user can pick from the tray. Ids match `FONTS` in src-tauri/src/tray.rs.
 * Each font's CSS is a separate chunk, loaded only when picked. Bought fonts dropped into
 * public/fonts/ get an entry here with a `FontFace` loader.
 */
import { t } from "../i18n";

export interface LyricFont {
  id: string;
  family: string;
  /** Used for letters the font lacks (the Druk Cond/XCond trials have no ğ ş ı İ ö ü ç). */
  fallback?: string;
  load: () => Promise<unknown>;
}

/**
 * Loads extra fonts from public/fonts/ (gitignored: not redistributable). Each entry is a
 * file and the weight range it covers.
 */
export function fontFiles(family: string, files: [url: string, weight: string][]) {
  return () =>
    Promise.all(
      files.map(([url, weight]) => {
        const face = new FontFace(family, `url(${url})`, { weight });
        document.fonts.add(face);
        return face.load();
      }),
    );
}

/** Full Druk files (with Turkish letters). */
const full = (name: string) => `/fonts/druk/${name}.ttf`;
/** Trial files: Latin letters only, so these need a fallback. */
const druk = (name: string) => `/fonts/druk/${name}-Trial.otf`;

export const LYRIC_FONTS: LyricFont[] = [
  {
    id: "druk", family: "Druk",
    load: fontFiles("Druk", [[full("Druk-Medium"), "100 500"], [full("Druk-Bold"), "501 700"], [full("Druk-Heavy"), "701 800"], [full("Druk-Super"), "801 1000"]]),
  },
  {
    id: "druk-text-wide", family: "Druk Text Wide",
    load: fontFiles("Druk Text Wide", [[full("DrukTextWide-Medium"), "100 500"], [full("DrukTextWide-Bold"), "501 750"], [full("DrukTextWide-Heavy"), "751 1000"]]),
  },
  { id: "druk-text", family: "Druk Text", load: fontFiles("Druk Text", [[full("DrukText-Super"), "100 1000"]]) },
  { id: "druk-cond", family: "Druk Cond", fallback: "Anton", load: fontFiles("Druk Cond", [[druk("DrukCond-Super"), "100 1000"]]) },
  { id: "druk-xcond", family: "Druk XCond", fallback: "Bebas Neue", load: fontFiles("Druk XCond", [[druk("DrukXCond-Super"), "100 1000"]]) },
  { id: "inter", family: "Inter Variable", load: () => import("@fontsource-variable/inter") },
  { id: "bebas", family: "Bebas Neue", load: () => import("@fontsource/bebas-neue") },
  { id: "anton", family: "Anton", load: () => import("@fontsource/anton") },
  { id: "oswald", family: "Oswald Variable", load: () => import("@fontsource-variable/oswald") },
  { id: "montserrat", family: "Montserrat Variable", load: () => import("@fontsource-variable/montserrat") },
  { id: "archivo-black", family: "Archivo Black", load: () => import("@fontsource/archivo-black") },
  { id: "cinzel", family: "Cinzel Variable", load: () => import("@fontsource-variable/cinzel") },
  { id: "playfair", family: "Playfair Display Variable", load: () => import("@fontsource-variable/playfair-display") },
  { id: "bodoni", family: "Bodoni Moda Variable", load: () => import("@fontsource-variable/bodoni-moda") },
  { id: "instrument-serif", family: "Instrument Serif", load: () => import("@fontsource/instrument-serif") },
  { id: "syne", family: "Syne Variable", load: () => import("@fontsource-variable/syne") },
  { id: "unbounded", family: "Unbounded Variable", load: () => import("@fontsource-variable/unbounded") },
  { id: "space-grotesk", family: "Space Grotesk Variable", load: () => import("@fontsource-variable/space-grotesk") },
  { id: "big-shoulders", family: "Big Shoulders Display Variable", load: () => import("@fontsource-variable/big-shoulders-display") },
  { id: "league-spartan", family: "League Spartan Variable", load: () => import("@fontsource-variable/league-spartan") },
  { id: "poppins", family: "Poppins", load: () => import("@fontsource/poppins/700.css").then(() => import("@fontsource/poppins/900.css")) },
  { id: "michroma", family: "Michroma", load: () => import("@fontsource/michroma") },
  { id: "dela-gothic", family: "Dela Gothic One", load: () => import("@fontsource/dela-gothic-one") },
  { id: "bricolage", family: "Bricolage Grotesque Variable", load: () => import("@fontsource-variable/bricolage-grotesque") },
  { id: "tektur", family: "Tektur Variable", load: () => import("@fontsource-variable/tektur") },
  { id: "chakra", family: "Chakra Petch", load: () => import("@fontsource/chakra-petch/700.css") },
];

export function lyricFontById(id: string | null | undefined): LyricFont | null {
  return LYRIC_FONTS.find((font) => font.id === id) ?? null;
}

/** The bundled font whose CSS family is `family` (fallbacks are named by family). */
function fallbackId(family: string): string | undefined {
  return LYRIC_FONTS.find((font) => font.family === family)?.id;
}

/** Names shown in the control window. */
const LABELS: Record<string, string> = {
  druk: "Druk", "druk-text-wide": "Druk Text Wide", "druk-text": "Druk Text",
  "druk-cond": "Druk Cond", "druk-xcond": "Druk XCond", inter: "Inter",
  bebas: "Bebas Neue", anton: "Anton", oswald: "Oswald", montserrat: "Montserrat",
  "archivo-black": "Archivo Black", cinzel: "Cinzel", playfair: "Playfair Display",
  bodoni: "Bodoni Moda", "instrument-serif": "Instrument Serif", syne: "Syne",
  unbounded: "Unbounded", "space-grotesk": "Space Grotesk", "big-shoulders": "Big Shoulders",
  "league-spartan": "League Spartan", poppins: "Poppins", michroma: "Michroma",
  "dela-gothic": "Dela Gothic One", bricolage: "Bricolage Grotesque", tektur: "Tektur",
  chakra: "Chakra Petch",
};

/** Trial cuts: the label says so, in the UI language. */
const TRIALS = new Set(["druk-cond", "druk-xcond"]);

export function fontLabel(font: LyricFont): string {
  const name = LABELS[font.id] ?? font.family;
  return TRIALS.has(font.id) ? `${name} (${t("font.trial")})` : name;
}

/** Latest request per CSS variable, so a slow load never overwrites a newer pick. */
const requests = new Map<string, number>();

/**
 * Switches the lyrics to `id` (null = each mode's built-in font). The old font stays
 * until the new one has loaded, so lines never flash in a fallback face.
 */
export function applyLyricFont(id: string | null | undefined, root = document.documentElement): Promise<void> {
  return applyFont(id, root, "--lyric-font");
}

/** Loads font `id` and points CSS variable `name` on `root` at it (null clears it). */
export async function applyFont(id: string | null | undefined, root: HTMLElement, name: string): Promise<void> {
  const mine = (requests.get(name) ?? 0) + 1;
  requests.set(name, mine);
  const font = lyricFontById(id);
  if (!font) {
    root.style.removeProperty(name);
    return;
  }
  const fallback = font.fallback ? lyricFontById(fallbackId(font.fallback)) : null;
  await Promise.all([font.load(), fallback?.load()]);
  await document.fonts.load(`700 1em "${font.family}"`, "ĞğŞşİı");
  const families = [font.family, fallback?.family].filter(Boolean).map((name) => `"${name}"`);
  if (mine === requests.get(name)) root.style.setProperty(name, families.join(", "));
}
