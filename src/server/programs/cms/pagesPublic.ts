/**
 * Public reads of the CMS-driven marketing pages (docs/12 §3.1 `getPublicPage`, §5, §6.2, §6.4). Kept apart from the
 * admin programs (pages.ts) so a cache miss loads no purge or admin code.
 *
 * - A page is live (indexable) in `en` always and in another locale when `page_seo(pageKey, locale).live = 1`.
 * - A closed locale renders the English fallback (texts and SEO of `en`); its head points canonical at `en` and
 *   prints no hreflang (the route's head, shared/seo/head.ts).
 * - One `db.batch` with three queries: the page's and the shared texts (URL locale and `en`), every page's SEO row
 *   (the live map, and this page's SEO with its OG image), and the settings with their images.
 */
import { and, eq, inArray, isNotNull, like, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { groupsOfPage, isMarketingKey, LLMS_SUMMARY_EN, resolveTexts, textGroups, type TextGroup } from '#/i18n/marketing'
import { SEO_PAGES, type SeoPage } from '#/shared/cmsTypes'
import { LOCALES, type Locale } from '#/shared/marketingRoutes'
import type { PageImage, PublicPage } from '#/shared/pageTypes'
import * as schema from '../../db/schema'
import { Db } from '../../services/Db'
import { defaultPlan } from '../../services/Entitlements'
import { blogImagePath, named } from './blog'

const st = schema.siteTexts
const ps = schema.pageSeo
const ss = schema.siteSettings
const ogAsset = alias(schema.cmsAssets, 'og_asset')
const settingAsset = alias(schema.cmsAssets, 'setting_asset')

/** `key LIKE 'group.%'` for each group (group names have no LIKE wildcards). */
export const groupsWhere = (groups: ReadonlyArray<TextGroup>) => or(...groups.map((group) => like(st.key, `${group}.%`)))

/** The live locales of every page: `en` always, plus `page_seo.live = 1` rows. */
export const liveMap = (rows: ReadonlyArray<{ readonly pageKey: string; readonly locale: Locale; readonly live: boolean }>): Record<SeoPage, Array<Locale>> => {
  const out: Record<SeoPage, Array<Locale>> = { landing: ['en'], pricing: ['en'], faq: ['en'], contact: ['en'] }
  for (const row of rows) {
    const page = SEO_PAGES.find((p) => p === row.pageKey)
    if (page !== undefined && row.live && row.locale !== 'en' && !out[page].includes(row.locale)) out[page].push(row.locale)
  }
  for (const page of SEO_PAGES) out[page] = LOCALES.filter((l) => out[page].includes(l))
  return out
}

const Https = Schema.String.check(Schema.isPattern(/^https:\/\/[^/\\\s]+\S*$/))
const SameAs = Schema.Array(Schema.String)
const decodeString = Schema.decodeUnknownOption(Schema.String)
const decodeSameAs = Schema.decodeUnknownOption(SameAs)
const isHttps = Schema.is(Https)

/** A setting value as stored (JSON), or none when absent or of the wrong shape. */
const stringSetting = (value: unknown) => {
  const decoded = decodeString(value)
  return Option.isSome(decoded) && decoded.value.trim() !== '' ? decoded.value : null
}

const image = (row: { readonly key: string | null; readonly width: number | null; readonly height: number | null; readonly alt: string | null }, fallbackAlt: string): PageImage | null =>
  row.key === null ? null : { url: blogImagePath(row.key), width: row.width, height: row.height, alt: row.alt ?? fallbackAlt }

/** `getPublicPage(pageKey, locale)`: everything a CMS-driven marketing page renders. */
export const getPublicPage = Effect.fn('getPublicPage')(function* (pageKey: SeoPage, locale: Locale) {
  const db = yield* Db
  const groups = groupsOfPage(pageKey)
  const [texts, seoRows, settings] = yield* db.use((d) =>
    d.batch([
      d
        .select({ key: st.key, locale: st.locale, value: st.value })
        .from(st)
        .where(and(inArray(st.locale, locale === 'en' ? ['en'] : [locale, 'en']), isNotNull(st.value), groupsWhere(groups))),
      d
        .select({
          pageKey: ps.pageKey,
          locale: ps.locale,
          live: ps.live,
          title: ps.title,
          description: ps.description,
          ogKey: named<string | null>(ogAsset.r2Key, 'ogKey'),
          ogWidth: named<number | null>(ogAsset.width, 'ogWidth'),
          ogHeight: named<number | null>(ogAsset.height, 'ogHeight'),
          ogAlt: named<string | null>(ogAsset.alt, 'ogAlt'),
        })
        .from(ps)
        .leftJoin(ogAsset, eq(ogAsset.id, ps.ogAssetId))
        .limit(200),
      d
        .select({
          key: ss.key,
          value: ss.value,
          assetKey: named<string | null>(settingAsset.r2Key, 'assetKey'),
          assetWidth: named<number | null>(settingAsset.width, 'assetWidth'),
          assetHeight: named<number | null>(settingAsset.height, 'assetHeight'),
          assetAlt: named<string | null>(settingAsset.alt, 'assetAlt'),
        })
        .from(ss)
        // A string setting holding an asset id (`organization.logoAssetId`, `defaultOg.{locale}`) brings its image.
        .leftJoin(settingAsset, sql`${settingAsset.id} = (CASE WHEN json_valid(${ss.value}) AND json_type(${ss.value}) = 'text' THEN json_extract(${ss.value}, '$') END)`)
        .limit(100),
    ]),
  )
  const livePages = liveMap(seoRows)
  const contentLocale: Locale = livePages[pageKey].includes(locale) ? locale : 'en'
  const resolved = resolveTexts(groups, contentLocale, texts)
  const own = seoRows.find((row) => row.pageKey === pageKey && row.locale === contentLocale)

  const titleKey = `${pageKey}.meta.title`
  const descriptionKey = `${pageKey}.meta.description`
  const title = own?.title ?? (isMarketingKey(titleKey) ? (resolved[titleKey] ?? 'VizCad') : 'VizCad')
  const description = own?.description ?? (isMarketingKey(descriptionKey) ? (resolved[descriptionKey] ?? '') : '')

  const setting = (key: string) => settings.find((row) => row.key === key)
  const settingImage = (key: string) => {
    const row = setting(key)
    return row === undefined ? null : image({ key: row.assetKey, width: row.assetWidth, height: row.assetHeight, alt: row.assetAlt }, title)
  }
  const ogImage =
    (own === undefined ? null : image({ key: own.ogKey, width: own.ogWidth, height: own.ogHeight, alt: own.ogAlt }, title)) ??
    settingImage(`defaultOg.${contentLocale}`) ??
    settingImage('defaultOg.en')
  const sameAs = decodeSameAs(setting('organization.sameAs')?.value)
  const page: PublicPage = {
    pageKey,
    locale,
    contentLocale,
    livePages,
    texts: resolved,
    seo: { title, description, image: ogImage },
    organization: {
      legalName: stringSetting(setting('organization.legalName')?.value),
      sameAs: Option.isSome(sameAs) ? sameAs.value.filter((url) => isHttps(url) && URL.canParse(url)) : [],
      logoUrl: settingImage('organization.logoAssetId')?.url ?? null,
    },
    ...(pageKey === 'pricing'
      ? {
          plan: {
            storageBytes: defaultPlan.storageBytes,
            maxFileBytes: defaultPlan.maxFileBytes,
            seats: defaultPlan.seats,
            guests: defaultPlan.guests,
            trashRetentionDays: defaultPlan.trashRetentionDays,
          },
        }
      : {}),
  }
  return page
})

/** The `llms.txt` summary (`landing.llms.summary`, English only, §6.6). */
export const llmsSummary = Effect.gen(function* () {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d.select({ value: st.value }).from(st).where(and(eq(st.key, 'landing.llms.summary'), eq(st.locale, 'en'), isNotNull(st.value))).limit(1),
  )
  const value = rows[0]?.value
  return value === undefined || value === null || value.trim() === '' ? LLMS_SUMMARY_EN : value
})

export interface SitemapPage {
  readonly pageKey: SeoPage
  readonly live: ReadonlyArray<Locale>
  /** Newest publish of the page's SEO or texts per locale (Unix seconds). */
  readonly lastmod: Readonly<Partial<Record<Locale, number>>>
}

/** The group of a text key (`pricing` of `pricing.free.name`). */
const groupOf = (key: string): TextGroup | undefined => textGroups.find((group) => key.startsWith(`${group}.`))

/**
 * Every SEO page with its live locales and its `lastmod` per locale (§6.4: the newest `publishedAt` of the page's SEO
 * and texts; a live locale also shows English texts it does not override, so `en` texts count too). Two queries.
 */
export const sitemapPages = Effect.gen(function* () {
  const db = yield* Db
  const [seo, texts] = yield* db.use((d) =>
    d.batch([
      d.select({ pageKey: ps.pageKey, locale: ps.locale, live: ps.live, publishedAt: named<number | null>(ps.publishedAt, 'publishedAt') }).from(ps).limit(200),
      d
        .select({ key: st.key, locale: st.locale, publishedAt: named<number | null>(st.publishedAt, 'publishedAt') })
        .from(st)
        .where(and(isNotNull(st.publishedAt), groupsWhere(SEO_PAGES)))
        .limit(2000),
    ]),
  )
  const live = liveMap(seo)
  return SEO_PAGES.map((pageKey): SitemapPage => {
    const lastmod: Partial<Record<Locale, number>> = {}
    const bump = (locale: Locale, at: number | null) => {
      if (at !== null && at > (lastmod[locale] ?? 0)) lastmod[locale] = at
    }
    for (const row of seo) if (row.pageKey === pageKey) bump(row.locale, row.publishedAt)
    for (const row of texts) {
      if (groupOf(row.key) !== pageKey) continue
      if (row.locale === 'en') for (const locale of live[pageKey]) bump(locale, row.publishedAt)
      else bump(row.locale, row.publishedAt)
    }
    return { pageKey, live: live[pageKey], lastmod }
  })
})
