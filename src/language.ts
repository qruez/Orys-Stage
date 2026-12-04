import { onConfigChanged, systemLanguage, type Config } from "./ipc";
import { cachedLang, resolveLang, setLang } from "./i18n";

// Paint in the last used language at once, so an English setup does not flash Turkish
// while the config and the Windows language are read.
const cached = cachedLang();
if (cached) setLang(cached);

/** What Windows reports, read once; null until `startLanguage` has asked. */
let system: string | null = null;
/** The newest config seen, so a change that lands while Windows is being asked is not lost. */
let latest: Config | null = null;

/**
 * Puts the page in the user's language. With `follow`, it also listens for later changes from
 * any window or the tray; a page that already handles `config-changed` passes false and calls
 * `followConfigLanguage` from its own handler instead.
 */
export async function startLanguage(cfg: Config, follow = true): Promise<void> {
  latest ??= cfg;
  if (follow) await onConfigChanged(followConfigLanguage);
  system = await systemLanguage().catch(() => navigator.language);
  followConfigLanguage(latest);
}

export function followConfigLanguage(cfg: Config): void {
  latest = cfg;
  if (system !== null) setLang(resolveLang(cfg.language, system));
}
