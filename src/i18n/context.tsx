import { createContext, use, useState, useEffect, useCallback, useMemo, type ReactNode } from 'react'
import { DEFAULT_LOCALE, LOCALES, type Locale } from './locales'
import { dictionaries, servedLocale, type AppLocale, type I18nKey } from './dict'
import { formatText } from './format'

interface I18nContextValue {
  /** The language the app renders (texts, dates, numbers, `<html lang>`): the choice, or English where the app has no text for it. */
  locale: AppLocale
  /** The person's choice, for language pickers. */
  chosen: Locale
  setLocale: (locale: Locale) => void
  t: (key: I18nKey, params?: Readonly<Record<string, string | number>>) => string
}

const I18nContext = createContext<I18nContextValue | null>(null)

const getInitialLocale = (): Locale => {
  if (typeof window === 'undefined') return DEFAULT_LOCALE
  try {
    const saved = localStorage.getItem('vizcad_locale')
    if (saved && (LOCALES as readonly string[]).includes(saved)) {
      return saved as Locale
    }
    const nav = navigator.language?.toLowerCase()
    if (nav?.startsWith('tr')) return 'tr'
    if (nav?.startsWith('de')) return 'de'
    if (nav?.startsWith('es')) return 'es'
    if (nav?.startsWith('fr')) return 'fr'
  } catch {
    // ignore local storage restrictions
  }
  return DEFAULT_LOCALE
}

const translate = (locale: AppLocale) => (key: I18nKey, params?: Readonly<Record<string, string | number>>): string =>
  formatText(dictionaries[locale][key] ?? dictionaries.en[key] ?? key, params)

export function I18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale?: Locale }) {
  const [chosen, setChosen] = useState<Locale>(initialLocale ?? DEFAULT_LOCALE)
  const [detected, setDetected] = useState(initialLocale !== undefined)
  const locale = servedLocale(chosen)

  // Read the stored/browser locale after hydration so server and first client render match.
  useEffect(() => {
    if (initialLocale) return
    setChosen(getInitialLocale())
    setDetected(true)
  }, [initialLocale])

  // `<html lang>` names the language on screen, not the choice (WCAG 3.1.1): screen readers pick their voice from it.
  useEffect(() => {
    if (detected) document.documentElement.lang = locale
  }, [detected, locale])

  const setLocale = useCallback((next: Locale) => {
    setChosen(next)
    setDetected(true)
    try {
      localStorage.setItem('vizcad_locale', next)
    } catch {
      // ignore
    }
  }, [])

  const t = useMemo(() => translate(locale), [locale])
  const value = useMemo(() => ({ locale, chosen, setLocale, t }), [locale, chosen, setLocale, t])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

const outside: I18nContextValue = { locale: 'en', chosen: 'en', setLocale: () => {}, t: translate('en') }

export function useI18n(): I18nContextValue {
  // Rendered outside the provider: English.
  return use(I18nContext) ?? outside
}
