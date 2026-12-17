import { isOneOf } from '../shared/domain'

export const LOCALES = ['en', 'tr', 'de', 'es', 'fr'] as const
export type Locale = (typeof LOCALES)[number]
export const isLocale = isOneOf(LOCALES)

/** One value per locale, with no cast: a new locale in `LOCALES` fails `tsc` here until it is listed. */
export const byLocale = <T>(f: (locale: Locale) => T): Record<Locale, T> => ({ en: f('en'), tr: f('tr'), de: f('de'), es: f('es'), fr: f('fr') })

export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  tr: 'Türkçe',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
}

export const DEFAULT_LOCALE: Locale = 'en'
