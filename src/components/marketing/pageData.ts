import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import type { Locale } from '#/i18n/locales'
import { faqItems, type MarketingKey } from '#/i18n/marketing'
import type { SeoPage } from '#/shared/cmsTypes'
import { pagePaths } from '#/shared/marketingRoutes'
import type { PublicPage } from '#/shared/pageTypes'
import { buildHead, type HeadImage, sameAlternates } from '#/shared/seo/head'
import { type JsonLd, organization, softwareApplication, website } from '#/shared/seo/jsonld'
import { markStatus } from './blog/data'

/**
 * Data and head of the CMS-driven marketing pages (landing, pricing, FAQ; docs/12 §3, §6). The server function loads
 * server-only modules inside its handler, so Effect, Drizzle and the programs never reach the client bundle. Input is
 * only typed here; the server decodes it with Schema (http/marketingPages.ts) and answers 404 when it is invalid.
 */
const pageInput = (input: { readonly pageKey: SeoPage; readonly locale: Locale }) => input

export const loadMarketingPage = createServerFn({ method: 'GET' })
  .validator(pageInput)
  .handler(async ({ data }) => {
    const [{ env }, entry] = await Promise.all([import('cloudflare:workers'), import('#/server/http/entry.cms')])
    return markStatus(await entry.loadMarketingPage(env, data))
  })

/** A route loader: 404 becomes the router's not-found page; 500 stays a result the page renders (CmsPageFailed). */
export const cmsPageLoader = async (pageKey: SeoPage, locale: Locale) => {
  const result = await loadMarketingPage({ data: { pageKey, locale } })
  if (!result.ok && result.status === 404) throw notFound()
  return result
}

export const SITE_NAME = 'VizCad'

/** The page's links for the language switcher: live locales only (a closed locale is not offered). */
export const pageAlternates = (page: PublicPage) => sameAlternates(pagePaths[page.pageKey], page.livePages[page.pageKey])

const absoluteUrl = (siteUrl: URL, url: string) => (url.startsWith('/') ? `${siteUrl.origin}${url}` : url)

/**
 * `<head>` of a CMS page (docs/12 §6.1–§6.3). A closed locale (contentLocale `en`) gets canonical `en` and no
 * hreflang, because `sameAlternates` lists live locales only and `buildHead` prints hreflang for live URLs only.
 * `extraJsonLd` is the page's own node (FAQPage); landing and pricing add SoftwareApplication (no offers until Faz 8).
 */
export const marketingHead = (siteOrigin: string, page: PublicPage, extraJsonLd: ReadonlyArray<JsonLd> = []) => {
  const siteUrl = new URL(siteOrigin)
  const { seo, organization: org, contentLocale } = page
  const image: HeadImage | undefined =
    seo.image === null
      ? undefined
      : {
          url: absoluteUrl(siteUrl, seo.image.url),
          alt: seo.image.alt === '' ? seo.title : seo.image.alt,
          ...(seo.image.width !== null && seo.image.height !== null ? { width: seo.image.width, height: seo.image.height } : {}),
        }
  const jsonLd: Array<JsonLd> = [
    organization({
      siteUrl,
      name: SITE_NAME,
      logo: absoluteUrl(siteUrl, org.logoUrl ?? '/vizcad-logo-512.png'),
      ...(org.legalName === null ? {} : { legalName: org.legalName }),
      sameAs: org.sameAs,
    }),
    ...(page.pageKey === 'landing' ? [website({ siteUrl, name: SITE_NAME, locale: contentLocale })] : []),
    ...(page.pageKey === 'landing' || page.pageKey === 'pricing'
      ? [softwareApplication({ siteUrl, name: SITE_NAME, description: page.texts['landing.meta.description'] ?? seo.description, locale: contentLocale })]
      : []),
    ...extraJsonLd,
  ]
  const head = buildHead({
    siteUrl,
    locale: page.locale,
    alternates: pageAlternates(page),
    title: seo.title,
    description: seo.description,
    siteName: SITE_NAME,
    ...(image === undefined ? {} : { image }),
    jsonLd,
  })
  return { meta: [...head.meta], links: [...head.links], scripts: [...head.scripts] }
}

/** The head of a failed load: a title only (the response is a 500 that is never cached). */
export const failedHead = (title: string) => ({ meta: [{ title }] })

/** FAQ items to show: a question emptied in the CMS hides its item (`hideable`, docs/12 §3). */
export const visibleFaq = (text: (key: MarketingKey) => string) =>
  faqItems.map((id) => ({ id, question: text(`faq.${id}.q`).trim(), answer: text(`faq.${id}.a`).trim() })).filter((item) => item.question !== '' && item.answer !== '')

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** "5 GB", "100 MB": binary steps (Entitlements counts in MiB/GiB) with the usual short names, at most one decimal. */
export const planBytes = (bytes: number, locale: Locale): string => {
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024
    unit++
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} ${BYTE_UNITS[unit]}`
}
