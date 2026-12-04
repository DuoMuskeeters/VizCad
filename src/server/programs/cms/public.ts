import { Effect } from 'effect'
import { LOCALE_NAMES, LOCALES, type Locale } from '#/i18n/locales'
import type { SeoPage } from '#/shared/cmsTypes'
import { blogLocales, pagePaths, paths } from '#/shared/marketingRoutes'
import { liveLocales, sameAlternates, type Alternates } from '#/shared/seo/head'
import { buildLlmsTxt } from '../../cms/llms'
import { buildRobotsTxt } from '../../cms/robots'
import { buildRss } from '../../cms/rss'
import { buildSitemap, buildSitemapIndex, type SitemapEntry } from '../../cms/sitemap'
import { ResourceUnavailable } from '../../errors'
import { AppConfig } from '../../services/AppConfig'
import { fromUnixSeconds } from '../../time'
import { latestPosts, RSS_ITEMS, type SitemapPost, sitemapPosts } from './blog'
import { type SitemapLegal, sitemapLegal } from './legalPublic'
import { llmsSummary, type SitemapPage, sitemapPages } from './pagesPublic'
import { LEGAL_DESCRIPTIONS, LEGAL_TITLES } from '#/shared/legalTitles'

/**
 * Public SEO files (docs/12 §3.1, §6.4–§6.7), served from the edge cache like marketing pages.
 *
 * Sitemap locales: `en`, the blog locales (D9/K14, today `['en']`), every locale with a live page (6d,
 * `page_seo.live`) and every locale with its own published legal document (6e). Indexable URLs (§6.4): the live pages
 * (`SITEMAP_PAGES`), the blog list (page 1 only; `/blog/page/2` is never listed), public posts, authors with a public
 * post and the legal documents in the locales they were published in (an English fallback page and the `/v/{n}`
 * archive pages are never listed). Each URL lists its live locales plus `x-default`.
 */

/** Pages listed in the sitemaps (each in its live locales). A sitemap must never list a 404: only pages with a route. */
export const SITEMAP_PAGES: ReadonlyArray<SeoPage> = ['landing', 'pricing', 'faq', 'contact']

/** Locales with a sitemap, in LOCALES order. */
export const sitemapLocalesOf = (pages: ReadonlyArray<SitemapPage>, legal: ReadonlyArray<SitemapLegal> = []): ReadonlyArray<Locale> =>
  LOCALES.filter(
    (locale) =>
      locale === 'en' ||
      blogLocales.includes(locale) ||
      pages.some((page) => SITEMAP_PAGES.includes(page.pageKey) && page.live.includes(locale)) ||
      legal.some((doc) => doc.lastmod[locale] !== undefined),
  )

export const BLOG_NAME = 'VizCad Blog'
export const BLOG_DESCRIPTION = 'Guides and notes on viewing, sharing and reviewing 3D CAD files.'

export const robotsTxt = Effect.gen(function* () {
  const { appEnv, siteUrl } = yield* AppConfig
  return buildRobotsTxt({ appEnv, siteUrl })
})

export const sitemapIndexXml = Effect.gen(function* () {
  const { siteUrl } = yield* AppConfig
  const pages = yield* sitemapPages
  const legal = yield* sitemapLegal
  return buildSitemapIndex(sitemapLocalesOf(pages, legal).map((locale) => ({ loc: `${siteUrl.origin}${paths.sitemap(locale)}` })))
})

const entryFor = (origin: string, locale: Locale, alternates: Alternates, lastmod?: Date): SitemapEntry => {
  const href = (l: Locale) => `${origin}${alternates[l] ?? alternates.en}`
  return {
    loc: href(locale),
    ...(lastmod === undefined ? {} : { lastmod }),
    alternates: [...liveLocales(alternates).map((l) => ({ hreflang: l, href: href(l) })), { hreflang: 'x-default', href: href('en') }],
  }
}

/**
 * A legal document's entry: its own locales are its alternates; `x-default` is English when it has an English version,
 * else its only locale (kvkk is Turkish only). Not `entryFor`: that needs an `en` page.
 */
const legalEntry = (origin: string, locale: Locale, doc: SitemapLegal): SitemapEntry => {
  const own = LOCALES.filter((l) => doc.lastmod[l] !== undefined)
  const href = (l: Locale) => `${origin}${paths.legal(l, doc.kind)}`
  const lastmod = doc.lastmod[locale]
  return {
    loc: href(locale),
    ...(lastmod === undefined ? {} : { lastmod: fromUnixSeconds(lastmod) }),
    alternates: [...own.map((l) => ({ hreflang: l, href: href(l) })), { hreflang: 'x-default', href: href(own.includes('en') ? 'en' : (own[0] ?? locale)) }],
  }
}

const newest = (posts: ReadonlyArray<SitemapPost>) => (posts.length === 0 ? undefined : fromUnixSeconds(Math.max(...posts.map((p) => p.updatedAt))))

/**
 * One locale's sitemap; 404 for a locale without one (not in the index, never cached). One D1 batch for the pages (SEO
 * rows and text publish times); a blog locale adds one query for its posts and authors.
 */
export const sitemapXml = Effect.fn('sitemapXml')(function* (locale: Locale) {
  const { siteUrl } = yield* AppConfig
  const listed = (yield* sitemapPages).filter((page) => SITEMAP_PAGES.includes(page.pageKey))
  const legal = yield* sitemapLegal
  if (!sitemapLocalesOf(listed, legal).includes(locale)) return yield* new ResourceUnavailable()
  const origin = siteUrl.origin
  const pages = [
    ...listed.flatMap((page) => {
      if (!page.live.includes(locale)) return []
      const lastmod = page.lastmod[locale]
      return [entryFor(origin, locale, sameAlternates(pagePaths[page.pageKey], page.live), lastmod === undefined ? undefined : fromUnixSeconds(lastmod))]
    }),
    ...legal.filter((doc) => doc.lastmod[locale] !== undefined).map((doc) => legalEntry(origin, locale, doc)),
  ]
  if (!blogLocales.includes(locale)) return buildSitemap(pages)

  const rows = yield* sitemapPosts(blogLocales)
  const byPost = new Map<string, Array<SitemapPost>>()
  for (const row of rows) byPost.set(row.postId, [...(byPost.get(row.postId) ?? []), row])
  const here = rows.filter((row) => row.locale === locale)

  const blogList = entryFor(origin, locale, sameAlternates('/blog', blogLocales), newest(here))
  const posts = here.map((row) => {
    const alternates: Partial<Record<Locale, string>> = {}
    for (const t of byPost.get(row.postId) ?? []) alternates[t.locale] = paths.post(t.locale, t.slug)
    return entryFor(origin, locale, { ...alternates, en: alternates.en ?? paths.post(locale, row.slug) }, fromUnixSeconds(row.updatedAt))
  })
  const authorSlugs = [...new Set(here.flatMap((row) => (row.authorSlug === null ? [] : [row.authorSlug])))]
  const authors = authorSlugs.map((slug) => {
    const live = blogLocales.filter((l) => rows.some((row) => row.locale === l && row.authorSlug === slug))
    return entryFor(origin, locale, sameAlternates(`/authors/${slug}`, live), newest(here.filter((row) => row.authorSlug === slug)))
  })
  return buildSitemap([...pages, blogList, ...posts, ...authors])
})

/** `/blog/rss.xml` (and `/{locale}/blog/rss.xml` once the locale is in blogLocales): the 20 newest posts. */
export const rssXml = Effect.fn('rssXml')(function* (locale: Locale) {
  if (!blogLocales.includes(locale)) return yield* new ResourceUnavailable()
  const { siteUrl } = yield* AppConfig
  const posts = yield* latestPosts(locale, RSS_ITEMS)
  return buildRss({
    title: BLOG_NAME,
    description: BLOG_DESCRIPTION,
    link: `${siteUrl.origin}${paths.blogList(locale)}`,
    self: `${siteUrl.origin}${paths.rss(locale)}`,
    locale,
    items: posts.map((post) => ({
      title: post.title,
      url: `${siteUrl.origin}${paths.post(locale, post.slug)}`,
      excerpt: post.excerpt,
      category: post.category,
      publishedAt: post.publishedAt,
      updatedAt: post.updatedAt,
    })),
  })
})

export const LLMS_BLOG_POSTS = 30

/**
 * `/llms.txt` (§6.6): English. The summary is the `landing.llms.summary` site text; the pages that exist (landing,
 * pricing, FAQ, blog, the published English legal documents), the 30 newest `en` posts, and the home page of every
 * locale the landing is live in.
 */
export const llmsTxt = Effect.gen(function* () {
  const { siteUrl } = yield* AppConfig
  const origin = siteUrl.origin
  const posts = yield* latestPosts('en', LLMS_BLOG_POSTS)
  const summary = yield* llmsSummary
  const pages = yield* sitemapPages
  const landing = pages.find((page) => page.pageKey === 'landing')?.live ?? ['en']
  const legal = (yield* sitemapLegal).filter((doc) => doc.lastmod.en !== undefined)
  return buildLlmsTxt({
    summary,
    product: [
      { title: 'VizCad', url: `${origin}/`, description: 'What VizCad is and who it is for' },
      { title: 'Pricing', url: `${origin}${paths.page('en', 'pricing')}`, description: 'The free plan and its limits' },
      { title: 'FAQ', url: `${origin}${paths.page('en', 'faq')}`, description: 'File formats, sharing, guests and downloads' },
      { title: BLOG_NAME, url: `${origin}${paths.blogList('en')}`, description: BLOG_DESCRIPTION },
      ...legal.map((doc) => ({ title: LEGAL_TITLES[doc.kind].en, url: `${origin}${paths.legal('en', doc.kind)}`, description: LEGAL_DESCRIPTIONS[doc.kind].en })),
    ],
    blog: posts.map((post) => ({ title: post.title, url: `${origin}${paths.post('en', post.slug)}`, description: post.excerpt })),
    languages: landing.map((locale) => ({ title: LOCALE_NAMES[locale], url: `${origin}${paths.page(locale, 'landing')}` })),
  })
})
