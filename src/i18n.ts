/**
 * UI language: Turkish or English. The config holds the user's pick (`language`, null = follow
 * Windows); the Rust core reports what Windows uses, so the tray and the windows always agree.
 * Markup carries keys (`data-i18n`, `data-i18n-attr`); code asks `t(key)`.
 */

import { EDGE_LIGHT_HINTS, EDGE_LIGHT_LABELS, type EdgeLightSettings } from "./scene/edgeLightSettings";

export type Lang = "tr" | "en";

type EdgeLightMessage = `edgeLight.${keyof EdgeLightSettings}.${"label" | "hint"}`;
function edgeLightMessages(lang: Lang): Record<EdgeLightMessage, string> {
  return Object.fromEntries(Object.entries(EDGE_LIGHT_LABELS[lang]).flatMap(([field, label]) => [
    [`edgeLight.${field}.label`, label],
    [`edgeLight.${field}.hint`, EDGE_LIGHT_HINTS[lang][field as keyof EdgeLightSettings]],
  ])) as Record<EdgeLightMessage, string>;
}

const TR = {
  ...edgeLightMessages("tr"),
  "panel.settings": "Ayarlar",
  "panel.scenes": "Sahneler",
  "panel.scenesHint": "Bir masaüstü sahnesi seç ve Kapak Sisi'ni ayarla.",
  "panel.lyricsHint": "Yazıyı, hareketi ve şarkıyla birlikte yanan renkleri ayarla.",
  "panel.light": "Işık",
  "panel.lightHint": "Müziğe tepki veren ekran aydınlatmasını yönet.",
  "panel.widgets": "Bileşenler",
  "panel.widgetsHint": "Saati, ekran adını ve çalma sırasını düzenle.",
  "panel.displayHint": "Duvar kâğıdının masaüstündeki görünümünü ve çalışmasını yönet.",
  "panel.advanced": "Gelişmiş",
  "panel.advancedHint": "Uygulama dilini ve Windows başlangıç ayarını seç.",
  "panel.about": "Hakkında",
  "panel.aboutHint": "Müzikle eşzamanlı, etkileşimli Windows duvar kâğıdı.",
  "panel.gallery": "Sahne galerisi",
  "panel.jump": "Ayar grubuna git",
  "panel.sceneChoice": "Masaüstü sahnesi",
  "panel.sceneChoiceHint": "Duvar kâğıdına uygulamak için bir sahne seç.",
  "panel.backgroundHint": "Kendi sahnen için bir görsel ya da video seç.",
  "panel.chooseBackground": "Dosya seç",
  "panel.blur": "Bulanıklık",
  "panel.blurHint": "Kapaktan yayılan ışığın ne kadar yumuşak olacağını belirler.",
  "panel.scrim": "Karartma",
  "panel.scrimHint": "Kapak ışığının üzerindeki koyu katmanın yoğunluğu.",
  "panel.intro": "Parça girişi",
  "panel.introHint": "Yeni parçada ışığa geçmeden önce kapak ve şarkı bilgilerini göster.",
  "panel.hold": "Kapak bekleme süresi",
  "panel.holdHint": "Kapak kartının geçiş başlamadan önce ekranda kaldığı süre.",
  "panel.seconds": "sn",
  "panel.typography": "Tipografi",
  "panel.fontHint": "Sözlerin temel yazı tipini seç.",
  "panel.scale": "Yazı boyutu",
  "panel.scaleHint": "Sahneye göre hesaplanan yazı boyutunu ölçekle.",
  "panel.lineSpacing": "Satır aralığı",
  "panel.lineSpacingHint": "Alt alta gelen söz satırları arasındaki boşluğu ayarla.",
  "panel.letterSpacing": "Harf aralığı",
  "panel.letterSpacingHint": "Harf aralığını yazı boyutuna göre daralt veya genişlet.",
  "panel.weight": "Yazı kalınlığı",
  "panel.weightHint": "Temel yazı ağırlığı. Kullanılabilen ağırlıklar yazı tipine bağlıdır.",
  "panel.alignment": "Hizalama",
  "panel.alignmentHint": "Sözleri sahnedeki söz alanına göre hizala.",
  "panel.left": "Sol",
  "panel.center": "Orta",
  "panel.right": "Sağ",
  "panel.textColour": "Yazı rengi kaynağı",
  "panel.textColourHint": "Şarkı kapağını, sahne paletini veya özel bir rengi kullan.",
  "panel.cover": "Kapak",
  "panel.custom": "Özel",
  "panel.customText": "Özel yazı rengi",
  "panel.customTextHint": "Sözlerin temel rengini seç.",
  "panel.accent": "Parıltı rengi kaynağı",
  "panel.accentHint": "Söz vurgularında kapağın rengini veya özel bir renk kullan.",
  "panel.customAccent": "Özel vurgu rengi",
  "panel.customAccentHint": "Sözlerin parıltı ve vurgu rengini seç.",
  "panel.motionChoice": "Hareket tarzı",
  "panel.motionChoiceHint": "Seçili tarz hareketli önizlenir. Diğer kartları üzerine gelerek veya klavyeyle önizle.",
  "panel.speed": "Hareket hızı",
  "panel.speedHint": "Bu tarzın hareket hızını ayarla. Sözcükler müzikle eşzamanlı kalır.",
  "panel.focusFollow": "Kapak rengini izle",
  "panel.focusFollowHint": "Söylenen sözleri kapaktan renklendir ve sözlerin genel parıltı rengini kullan.",
  "panel.focusSampleSung": "Gece",
  "panel.focusSampleUnsung": "ışığa döner",
  "panel.sung": "Söylenen söz rengi",
  "panel.sungHint": "Odak satırında söylenen sözlerin rengini seç.",
  "panel.unsung": "Söylenmemiş söz parlaklığı",
  "panel.unsungHint": "Henüz söylenmemiş hecelerin görünürlüğünü ayarla.",
  "panel.focusGlow": "Odak parıltı rengi",
  "panel.focusGlowHint": "Odak satırına özel parıltı rengini seç.",
  "panel.glowStrength": "Parıltı yoğunluğu",
  "panel.glowStrengthHint": "Odak çizgisindeki ışığın yoğunluğunu ayarla.",
  "panel.edgeEnabled": "Kenar ışığını göster",
  "panel.edgePresets": "Ön ayarlar",
  "panel.edgeMotion": "Hareket",
  "panel.edgeShape": "Biçim",
  "panel.edgeColour": "Renk",
  "panel.edgePerformance": "Performans",
  "panel.resetGroup": "Grubu sıfırla · {group}",
  "panel.clockEnabled": "Saati göster",
  "panel.nickTextHint": "Masaüstünde görünecek adı yaz. Boş bırakırsan gizlenir.",
  "panel.nickFontHint": "Ekran adının yazı tipini seç.",
  "panel.nickStyleHint": "Ekran adının görsel stilini seç.",
  "panel.nickColourHint": "Özel bir renk seç veya kapak rengini izle.",
  "panel.queueHint": "Spotify masaüstü uygulamasındaki çalma sırasını göster.",
  "panel.queueCount": "Görünen şarkı sayısı",
  "panel.queueCountHint": "Çalma sırası panelindeki en fazla şarkı sayısı.",
  "panel.desktop": "Masaüstü",
  "panel.pauseHint": "Duvar kâğıdının hareketini sen devam ettirene kadar durdur.",
  "panel.editHint": "Sözleri, oynatıcıyı, saati ve adı sahnede konumlandır.",
  "panel.languageHint": "Arayüz, sistem tepsisi ve bileşenlerin dilini ayarla.",
  "panel.autostartHint": "Windows oturumu açıldığında Orys Stage’i başlat.",
  "panel.quitHint": "Duvar kâğıdını durdur ve uygulamayı kapat.",
  "panel.reset": "Sıfırla",
  "panel.resetSection": "Bölümü sıfırla",
  "panel.resetControl": "Varsayılana dön · {setting}",
  "panel.resetConfirm": "Bölüm sıfırlansın mı?",
  "panel.resetDescription": "{section} bölümündeki ayarlar varsayılan değerlerine döner.",
  "panel.cancel": "İptal",
  "panel.autosave": "Değişiklikler otomatik kaydedilir",
  "panel.saving": "Kaydediliyor…",
  "panel.saved": "Değişiklikler kaydedildi",
  "panel.sampleFirst": "Gece",
  "panel.sampleSecond": "ışığa",
  "panel.sampleThird": "dön",
  "panel.lyricSample": "Gece ışığa dönüyor",
  "panel.lyricSampleNext": "Ritim bizi taşıyor",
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
  "motion.constellation": "Takımyıldızı",
  "motion.poster": "Poster",
  "motion.metro": "Metro hattı",
  "motion.drift": "Sürüklenme",
  "motion.focus": "Odak satırı",
  "motion.reel": "Makara",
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
  "screen.queue": "Sıradaki şarkılar",
  "screen.queueNote": "Spotify'ın sırasındaki sonraki 5 şarkıyı kartın üstünde gösterir. Spotify masaüstü uygulaması çalışıyor olmalı.",
  "screen.edgeGlow": "Kenar ışığı",
  "screen.edgeGlowNote": "Ekranın kenarlarında müziğe göre kalınlaşan, kayan ve renk değiştiren bir ışık çizgisi.",
  "screen.queueCovers": "Sıradaki şarkıların kapakları",
  "screen.queueCoversNote": "Kapakları Apple'ın iTunes aramasından bulur; bunun için sıradaki şarkıların adı ve sanatçısı Apple'a gönderilir. Kapalıyken satırlarda yalnızca baş harf görünür.",
  "queue.title": "Sırada",
  "queue.label": "Sıradaki şarkılar",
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
  "sceneName.ambient": "Kapak Sisi",
} as const;

export type Key = keyof typeof TR;

const EN: Record<Key, string> = {
  ...edgeLightMessages("en"),
  "panel.settings": "Settings",
  "panel.scenes": "Scenes",
  "panel.scenesHint": "Choose a scene for your desktop and tune Cover Haze.",
  "panel.lyricsHint": "Tune lyric typography, motion and the colours that follow the song.",
  "panel.light": "Light",
  "panel.lightHint": "Manage the lighting that responds to your music.",
  "panel.widgets": "Widgets",
  "panel.widgetsHint": "Configure the clock, on-screen name and play queue.",
  "panel.displayHint": "Manage how the wallpaper looks and runs on your desktop.",
  "panel.advanced": "Advanced",
  "panel.advancedHint": "Choose the app language and how it starts with Windows.",
  "panel.about": "About",
  "panel.aboutHint": "An interactive Windows wallpaper synced to your music.",
  "panel.gallery": "Scene gallery",
  "panel.jump": "Jump to settings group",
  "panel.sceneChoice": "Desktop scene",
  "panel.sceneChoiceHint": "Choose a scene to apply it to your wallpaper.",
  "panel.backgroundHint": "Choose an image or video for your own background.",
  "panel.chooseBackground": "Choose file",
  "panel.blur": "Blur",
  "panel.blurHint": "Softens the light sampled from the album cover.",
  "panel.scrim": "Darkness",
  "panel.scrimHint": "Sets the strength of the dark layer over the cover light.",
  "panel.intro": "Track intro",
  "panel.introHint": "Show the cover and track details before fading into the haze.",
  "panel.hold": "Cover hold",
  "panel.holdHint": "How long the cover card stays on screen before the transition.",
  "panel.seconds": "s",
  "panel.typography": "Typography",
  "panel.fontHint": "Choose the base typeface for lyrics.",
  "panel.scale": "Text size",
  "panel.scaleHint": "Scale the text size calculated for the scene.",
  "panel.lineSpacing": "Line spacing",
  "panel.lineSpacingHint": "Adjust the space between stacked lines of lyrics.",
  "panel.letterSpacing": "Letter spacing",
  "panel.letterSpacingHint": "Tighten or widen tracking relative to the text size.",
  "panel.weight": "Text weight",
  "panel.weightHint": "Set the base weight. Available weights depend on the typeface.",
  "panel.alignment": "Alignment",
  "panel.alignmentHint": "Align lyrics within their area on the scene.",
  "panel.left": "Left",
  "panel.center": "Centre",
  "panel.right": "Right",
  "panel.textColour": "Text colour source",
  "panel.textColourHint": "Use a tint from the album cover, the scene palette or a custom colour.",
  "panel.cover": "Cover",
  "panel.custom": "Custom",
  "panel.customText": "Custom text colour",
  "panel.customTextHint": "Choose the base colour of the lyrics.",
  "panel.accent": "Glow colour source",
  "panel.accentHint": "Use the album cover or a custom accent for lyric glows.",
  "panel.customAccent": "Custom accent",
  "panel.customAccentHint": "Choose the accent used in lyric glows and highlights.",
  "panel.motionChoice": "Motion style",
  "panel.motionChoiceHint": "The selected style plays a preview. Hover or focus another card to see its motion.",
  "panel.speed": "Motion speed",
  "panel.speedHint": "Set the speed for this style. Words stay in sync with the song.",
  "panel.focusFollow": "Follow cover accent",
  "panel.focusFollowHint": "Tint sung words from the cover and use the global lyric glow accent.",
  "panel.focusSampleSung": "The night",
  "panel.focusSampleUnsung": "turns to light",
  "panel.sung": "Sung text colour",
  "panel.sungHint": "Choose the colour of sung words in Focus.",
  "panel.unsung": "Unsung text brightness",
  "panel.unsungHint": "Adjust the visibility of words before they are sung.",
  "panel.focusGlow": "Focus glow colour",
  "panel.focusGlowHint": "Choose a glow colour specifically for the Focus line.",
  "panel.glowStrength": "Glow strength",
  "panel.glowStrengthHint": "Adjust the strength of the light around the Focus line.",
  "panel.edgeEnabled": "Show edge light",
  "panel.edgePresets": "Presets",
  "panel.edgeMotion": "Motion",
  "panel.edgeShape": "Shape",
  "panel.edgeColour": "Colour",
  "panel.edgePerformance": "Performance",
  "panel.resetGroup": "Reset group · {group}",
  "panel.clockEnabled": "Show clock",
  "panel.nickTextHint": "Enter the name to display on the desktop. Leave it blank to hide it.",
  "panel.nickFontHint": "Choose the typeface for the on-screen name.",
  "panel.nickStyleHint": "Choose the finish for the on-screen name.",
  "panel.nickColourHint": "Pick any colour or follow the album cover.",
  "panel.queueHint": "Show the play queue from the Spotify desktop app.",
  "panel.queueCount": "Songs shown",
  "panel.queueCountHint": "Set how many upcoming songs the panel can show.",
  "panel.desktop": "Desktop",
  "panel.pauseHint": "Pause wallpaper motion until you resume it.",
  "panel.editHint": "Position lyrics, the player, clock and on-screen name.",
  "panel.languageHint": "Set the language for the interface, tray and widgets.",
  "panel.autostartHint": "Launch Orys Stage when you sign in to Windows.",
  "panel.quitHint": "Stop the wallpaper and exit the app.",
  "panel.reset": "Reset",
  "panel.resetSection": "Reset section",
  "panel.resetControl": "Restore default · {setting}",
  "panel.resetConfirm": "Reset this section?",
  "panel.resetDescription": "Restore the default values for settings in {section}.",
  "panel.cancel": "Cancel",
  "panel.autosave": "Changes save automatically",
  "panel.saving": "Saving…",
  "panel.saved": "Changes saved",
  "panel.sampleFirst": "Into",
  "panel.sampleSecond": "the",
  "panel.sampleThird": "light",
  "panel.lyricSample": "The night turns into light",
  "panel.lyricSampleNext": "The rhythm carries us",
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
  "motion.constellation": "Constellation",
  "motion.poster": "Poster",
  "motion.metro": "Metro line",
  "motion.drift": "Drift",
  "motion.focus": "Focus line",
  "motion.reel": "Reel",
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
  "screen.queue": "Upcoming songs",
  "screen.queueNote": "Shows the next 5 songs from Spotify's queue above the card. The Spotify desktop app has to be running.",
  "screen.edgeGlow": "Edge light",
  "screen.edgeGlowNote": "A line of light along the screen edges that thickens, travels and shifts colour with the music.",
  "screen.queueCovers": "Covers for upcoming songs",
  "screen.queueCoversNote": "Finds covers through Apple's iTunes Search, which means the title and artist of the upcoming songs are sent to Apple. When off, rows show only a letter.",
  "queue.title": "Up next",
  "queue.label": "Upcoming songs",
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
  "sceneName.ambient": "Cover Haze",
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
