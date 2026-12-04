# Orys Stage design system

The app's own windows (control window, layout editor) dress as a **gig ticket**: a stub in pink
ticket stock reads back what is on the desktop now, a perforation tears it off, and the
controls sit below on venue charcoal. The wallpaper itself (lyrics, scenes, now-playing card)
follows the song and is not covered here.

Runtime: WebView2 only (evergreen
Chromium), so `appearance: base-select`, `:has()` and oklch are used without fallbacks.

## Colour

| Token | Value | Use |
|---|---|---|
| `--ground` | `oklch(0.17 0.008 30)` | window ground, venue charcoal |
| `--ground-2` / `--ground-3` | `oklch(0.215 0.01 30)` / `oklch(0.26 0.012 30)` | inputs, hover |
| `--deep` | `oklch(0.125 0.007 30)` | picture wells (scene art, name stage) |
| `--line` / `--line-strong` | `oklch(0.31 0.012 30)` / `oklch(0.42 0.014 30)` | rules, borders, scrollbar thumb |
| `--ink` / `--ink-2` | `oklch(0.95 0.012 70)` / `oklch(0.75 0.016 50)` | text, secondary text |
| `--stock` | `oklch(0.8 0.09 20)` | ticket stock: the stub, selected states, the one primary button, focus rings, selection |
| `--stock-ink` / `--stock-ink-2` | `oklch(0.2 0.025 20)` / `oklch(0.38 0.06 20)` | type on stock, field labels on stock |
| `--error` | `oklch(0.8 0.13 45)` | status errors |

Stock always carries ink-black type, never white. One stock-coloured action per group.

## Type

- **Big Shoulders Display Variable** (self-hosted, 800, uppercase): wordmark, ticket field
  values, section heads, editor tags.
- **Segoe UI Variable Text**: everything read or operated. One body size (0.875rem), rank by
  weight and case, tabular numerals.
- Field labels on the stub: 0.7rem, 600, uppercase, 0.06em tracking. Uppercasing follows
  `<html lang>`, so Turkish gets İ.

## Layout

- Window 460x720, frameless. Stub and perforation stay fixed; `main` scrolls.
- Stub: wordmark and window buttons, then fields SCENE (full width, 2.1rem) and LYRIC FONT /
  MOTION (two columns, dashed rule between).
- Controls: label and control on one row (`6.5rem` label column). Toggles put the text left and
  the switch right. Scene tiles in two columns; the selected tile wears a stock label band.
- Sections separated by a 1px rule, heading 1.3rem.

## Components

- Perforation: punched holes (`radial-gradient` 2.4px every 10px) with half-moon notches at
  both window edges. The same holes run vertically on the editor toolbar's stub.
- Segmented choices, swatches, drawn switches (no native `[switch]` in WebView2 yet),
  `base-select` selects with a charcoal picker and stock checked option.
- Editor: stock tags above each box, stock resize handles, a ticket-strip toolbar (pink stub
  naming the scene, then actions on charcoal, Save in stock).

## Motion

Only colour, `translate` and `scale` transitions (0.1-0.22s, `cubic-bezier(0.16, 1, 0.3, 1)`).
Reduced motion drops them.

## Language

All UI text comes from `src/i18n.ts` (Turkish and English; Rust tray/dialog strings from
`src-tauri/src/i18n.rs`). Markup uses `data-i18n` and `data-i18n-attr`; the language is the
user's pick or, by default, the Windows display language.
