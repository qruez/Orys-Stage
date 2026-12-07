import { currentLang } from "./i18n";

export const EN = {
  undo: "Undo", redo: "Redo", inspector: "Layout", elements: "Boxes", geometry: "Position and size",
  units: "Units", width: "Width", height: "Height", aspect: "Lock aspect ratio", guides: "Alignment",
  snap: "Snap to screen and boxes", grid: "Grid", gridStep: "Grid spacing in pixels",
  safe: "Safe area", safeInset: "Safe area inset as a percentage", lyrics: "Lyric preview", motion: "Style",
  textScale: "Text size", autoFit: "100% uses auto-fit. Text size applies to all styles.", minimum: "Minimum",
  sample: "Sample lyrics", play: "Play preview", sampleText: "We follow the midnight light",
  nextSample: "Until morning comes", tight: "Text falls below the readable size for this style. Enlarge the lyrics box.",
  failed: "The change could not be saved. Try again.",
  hint: "Drag a box or handle. Shift locks its ratio and Alt resizes from its center. Arrows move 1 px, Shift + arrows move 10 px.",
};

export const TR: Record<keyof typeof EN, string> = {
  undo: "Geri al", redo: "Yinele", inspector: "Yerleşim", elements: "Kutular", geometry: "Konum ve boyut",
  units: "Birim", width: "Genişlik", height: "Yükseklik", aspect: "Oranı kilitle", guides: "Hizalama",
  snap: "Ekrana ve kutulara yapış", grid: "Izgara", gridStep: "Piksel cinsinden ızgara aralığı",
  safe: "Güvenli alan", safeInset: "Yüzde olarak güvenli alan kenar boşluğu", lyrics: "Söz önizlemesi", motion: "Stil",
  textScale: "Metin boyutu", autoFit: "%100 otomatik sığdırır. Metin boyutu tüm stillere uygulanır.", minimum: "En az",
  sample: "Örnek söz", play: "Önizlemeyi oynat", sampleText: "Gece ışığının peşindeyiz",
  nextSample: "Sabah olana dek", tight: "Yazı bu stilin okunabilir boyutunun altında. Söz kutusunu büyütün.",
  failed: "Değişiklik kaydedilemedi. Tekrar deneyin.",
  hint: "Kutuyu veya tutamacı sürükleyin. Shift oranı korur, Alt merkezden boyutlandırır. Oklar 1 px, Shift + oklar 10 px taşır.",
};

export function editorText(key: keyof typeof EN): string {
  return (currentLang() === "tr" ? TR : EN)[key];
}
