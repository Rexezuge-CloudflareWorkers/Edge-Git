import { spaI18n } from '../i18n';

/**
 * Normalize an arbitrary language tag to one of the supported language tags.
 * Unknown tags fall back to `en`; resolution is the kit's (`zh-Hant-TW` and `zh-HK` land on `zh-TW`, a bare `zh`
 * on the first supported Chinese bundle).
 */
export function normalizeLocale(tag: string | null | undefined): string {
  return spaI18n.normalize(tag);
}

/**
 * Resolve the active locale: explicit `lng` first, then the stored SPA language, then the browser language,
 * defaulting to `en`.
 */
export function resolveLocale(lng?: string | null): string {
  if (lng) return normalizeLocale(lng);
  return spaI18n.detect();
}

export function formatDateLocale(date: Date, lng?: string | null, options?: Intl.DateTimeFormatOptions): string {
  return date.toLocaleDateString(resolveLocale(lng), options);
}
