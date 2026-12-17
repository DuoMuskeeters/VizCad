/**
 * The parts of the site text registry (marketing.ts) that every marketing page loads: the types, the `shared` texts
 * (top bar and footer) and the helpers route `head` functions need. Route options stay in the client entry chunk and the
 * page frame is on every page, so they import this small module, never the registry with every page's default texts
 * (docs/12 "Pazarlama JS bütçesi"). The server resolves every key of a page, so a page never needs other defaults.
 */
import type { Locale } from './locales'

/**
 * Page groups. A page reads its own group plus `shared` (top bar and footer). `blog` and `legal` (page shells) are
 * registered when those shells read the CMS.
 */
export const textGroups = ['shared', 'landing', 'pricing', 'faq', 'contact', 'blog', 'legal'] as const
export type TextGroup = (typeof textGroups)[number]

export interface TextDef {
  readonly group: TextGroup
  /** Longest value in characters (the server refuses longer with `TextTooLong`). */
  readonly max: number
  /**
   * A page may go live in a locale only when every required key of the page (and of `shared`) has a value in that
   * locale, in D1 or in code (docs/12 §6.2). Default true.
   */
  readonly required?: boolean
  /** An empty value is allowed and hides the item in that locale (FAQ questions, §5.1). */
  readonly hideable?: boolean
  readonly en: string
  /** Translations kept in code (the `app.ts`/`files.ts` pattern). Turkish is complete; others are admin work. */
  readonly tr?: string
  readonly de?: string
  readonly es?: string
  readonly fr?: string
}


/** FAQ items in display order. Adding a question is a code change (§5.1); admins change the texts. */
export const faqItems = ['what', 'formats', 'install', 'share', 'guests', 'download', 'plan'] as const
export type FaqItem = (typeof faqItems)[number]

export { formatText } from './format'

export const sharedTexts = {
  // On every marketing page (a change purges the whole host, §7.4).
  // Landmark names (screen readers announce them in the page's language).
  'shared.nav.label': { group: 'shared', max: 30, en: 'Main', tr: 'Ana menü', de: 'Hauptmenü', es: 'Menú principal', fr: 'Menu principal' },
  'shared.footer.label': { group: 'shared', max: 30, en: 'Footer', tr: 'Alt bilgi', de: 'Fußzeile', es: 'Pie de página', fr: 'Pied de page' },
  'shared.breadcrumb': { group: 'shared', max: 30, en: 'Breadcrumb', tr: 'Konum', de: 'Brotkrumen', es: 'Ruta de navegación', fr: 'Fil d’Ariane' },
  'shared.nav.signIn': { group: 'shared', max: 30, en: 'Sign in', tr: 'Giriş yap' },
  'shared.nav.startFree': { group: 'shared', max: 30, en: 'Start free', tr: 'Ücretsiz başla' },
  'shared.footer.pricing': { group: 'shared', max: 30, en: 'Pricing', tr: 'Fiyatlandırma' },
  'shared.footer.faq': { group: 'shared', max: 30, en: 'FAQ', tr: 'SSS' },
  'shared.footer.blog': { group: 'shared', max: 30, en: 'Blog', tr: 'Blog' },
  'shared.footer.contact': { group: 'shared', max: 30, en: 'Contact', tr: 'İletişim' },
  'shared.footer.privacy': { group: 'shared', max: 30, en: 'Privacy', tr: 'Gizlilik' },
  'shared.footer.terms': { group: 'shared', max: 30, en: 'Terms', tr: 'Koşullar' },
  'shared.footer.cookies': { group: 'shared', max: 30, en: 'Cookies', tr: 'Çerezler', de: 'Cookies', es: 'Cookies', fr: 'Cookies' },
  // Links to the Turkish-only KVKK notice (/tr/legal/kvkk) from every locale.
  'shared.footer.kvkk': { group: 'shared', max: 40, en: 'KVKK notice', tr: 'KVKK Aydınlatma Metni', de: 'KVKK-Hinweis', es: 'Aviso KVKK', fr: 'Avis KVKK' },
  // A page whose data failed to load (500): only code texts are available then.
  'shared.error.title': { group: 'shared', max: 60, en: 'Something broke', tr: 'Bir şeyler bozuldu', de: 'Etwas ist schiefgelaufen', es: 'Algo salió mal', fr: 'Une erreur est survenue' },
  'shared.error.body': {
    group: 'shared',
    max: 200,
    en: 'We could not load this page. Try again in a moment.',
    tr: 'Bu sayfayı yükleyemedik. Birazdan tekrar dene.',
    de: 'Wir konnten diese Seite nicht laden. Versuche es gleich noch einmal.',
    es: 'No pudimos cargar esta página. Inténtalo de nuevo en un momento.',
    fr: 'Nous n’avons pas pu charger cette page. Réessayez dans un instant.',
  },
  // The root 404 and the blog's (any path; the URL's locale).
  'shared.notFound.title': { group: 'shared', max: 60, en: 'This page does not exist', tr: 'Bu sayfa yok', de: 'Diese Seite gibt es nicht', es: 'Esta página no existe', fr: 'Cette page n’existe pas' },
  'shared.notFound.body': {
    group: 'shared',
    max: 200,
    en: 'It may have been moved or removed.',
    tr: 'Taşınmış ya da kaldırılmış olabilir.',
    de: 'Sie wurde vielleicht verschoben oder entfernt.',
    es: 'Puede que se haya movido o eliminado.',
    fr: 'Elle a peut-être été déplacée ou supprimée.',
  },
  'shared.notFound.home': { group: 'shared', max: 40, en: 'Go to the home page', tr: 'Ana sayfaya dön', de: 'Zur Startseite', es: 'Ir a la página de inicio', fr: 'Aller à l’accueil' },
} as const satisfies Record<string, TextDef>

export type SharedKey = keyof typeof sharedTexts

/**
 * The frame's text: the page's resolved `shared` texts (CMS), else the code text of the URL's locale, else English. Blog
 * pages do not load site texts yet, so they show the code texts.
 */
export const sharedLookup = (texts: Readonly<Partial<Record<string, string>>> | undefined, locale: Locale) => (key: SharedKey) => {
  const entry: TextDef = sharedTexts[key]
  return texts?.[key] ?? entry[locale] ?? entry.en
}
