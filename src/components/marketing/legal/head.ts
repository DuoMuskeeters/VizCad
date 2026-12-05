import type { Locale } from '#/i18n/locales'
import type { LegalDocumentView } from '#/shared/legalTypes'
import { paths } from '#/shared/marketingRoutes'
import { type Alternates, buildHead } from '#/shared/seo/head'
import { breadcrumbList } from '#/shared/seo/jsonld'

/**
 * Head of a legal page (docs/12 §8.2, §6.2). Its own small module: route `head()`s run in the client entry chunk, so
 * this imports no component or text table (the server sends the title and description).
 *
 * - Current version in its own locale: canonical is the page, hreflang lists the locales with their own version, when
 *   English is one of them (every hreflang set needs its `x-default`); otherwise no hreflang (the Turkish-only KVKK).
 * - English fallback (no version in the URL's locale yet): canonical is the English page, no hreflang (§6.2).
 * - Archived version (`/v/{n}`): canonical is itself, `noindex`, no hreflang.
 */
export const legalHead = (siteOrigin: string, doc: LegalDocumentView, path: string) => {
  const siteUrl = new URL(siteOrigin)
  const own = doc.contentLocale === doc.locale
  const self: Alternates = { en: path, [doc.locale]: path }
  const alternates: Alternates = doc.archived
    ? self
    : !own
      ? { en: paths.legal('en', doc.kind) }
      : doc.alternates.en !== undefined
        ? { ...doc.alternates, en: doc.alternates.en }
        : self
  const hreflang = !doc.archived && own && doc.alternates.en !== undefined && doc.kind !== 'kvkk'
  const url = `${siteUrl.origin}${own || doc.archived ? path : paths.legal('en', doc.kind)}`
  const head = buildHead({
    siteUrl,
    locale: doc.locale,
    alternates,
    title: `${doc.archived ? `${doc.title} (v${doc.version})` : doc.title} · VizCad`,
    description: doc.description,
    siteName: 'VizCad',
    ...(doc.archived ? { noindex: true } : {}),
    ...(hreflang ? {} : { hreflang: false }),
    jsonLd: [
      breadcrumbList([
        { name: 'Home', url: `${siteUrl.origin}${paths.page(doc.locale, 'landing')}` },
        { name: doc.title, url },
      ]),
    ],
  })
  return { meta: [...head.meta], links: [...head.links], scripts: [...head.scripts] }
}

/** Head of a page whose data did not load (500, never cached). */
export const legalFailedHead = (locale: Locale) => ({ meta: [{ title: locale === 'tr' ? 'Yasal · VizCad' : 'Legal · VizCad' }] })
