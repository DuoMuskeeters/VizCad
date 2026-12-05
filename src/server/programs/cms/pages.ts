/**
 * Page SEO and per-locale publishing of pages behind `/api/cms` (docs/12 §3.2 `listPages`, `savePageSeoDraft`,
 * `publishPageSeo`, `setPageLive`; §6.2; §9 "Sayfalar"). Callers are platform admins.
 *
 * - **SEO draft.** `draftTitle`, `draftDescription` and `draftOgAssetId` are what the admin edits; publishing copies
 *   them to the live fields (and they stay as the next draft's start). The page's code texts (`{page}.meta.*`) are the
 *   defaults when a field is empty.
 * - **Live.** `page_seo.live = 1` makes the page indexable in that locale: own canonical, hreflang, sitemap. `en` is
 *   always live. A locale goes live only when every required key of the page and of `shared` has a value there, in D1
 *   or in code (`TranslationIncomplete` with the missing keys). Turning a locale off is always allowed.
 * - **Purge.** SEO of a locale purges that page there (`en`: every locale, which shows English when closed); a live flip
 *   purges the page in every locale, every sitemap and the index. Without purge config: `CacheError`, nothing written.
 */
import { and, eq, isNotNull, or, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { isMarketingKey, keysOfGroup, type MarketingKey, missingKeys, textDef } from '#/i18n/marketing'
import { type AdminPage, type AdminPageList, PAGE_SEO_LIMITS, type PageChanged, type PageSeoFields, SEO_PAGES, type SeoPage } from '#/shared/cmsTypes'
import { LOCALES, type Locale, pagePaths } from '#/shared/marketingRoutes'
import { affectedUrls } from '../../cms/affectedUrls'
import * as schema from '../../db/schema'
import { AssetUnavailable, TextTooLong, TranslationIncomplete, UnknownPage, ValidationError } from '../../errors'
import { AppConfig } from '../../services/AppConfig'
import { Db } from '../../services/Db'
import { fromUnixSeconds, toUnixSeconds } from '../../time'
import { drainCachePurges, enqueuePurges, PUBLISH_MAX_CALLS } from '../cachePurges'
import type { Caller } from '../shared'
import { nowSeconds, runBatch } from '../shared'
import { blogImagePath } from './blog'
import { requireConfigured } from './cache'
import { groupsWhere } from './pagesPublic'

const ps = schema.pageSeo
const st = schema.siteTexts

export const isSeoPage = (value: string): value is SeoPage => (SEO_PAGES as ReadonlyArray<string>).includes(value)

const requirePage = (pageKey: string) => (isSeoPage(pageKey) ? Effect.succeed(pageKey) : Effect.fail(new UnknownPage()))

const blankToNull = (value: string | null) => (value === null || value.trim() === '' ? null : value.trim())

const defaultOf = (key: string): string | null => (isMarketingKey(key) ? textDef(key).en : null)

/** Published values of the page's and the shared keys in one locale, for `missingKeys`. */
const publishedLookup = (rows: ReadonlyArray<{ readonly key: string; readonly locale: Locale; readonly value: string | null }>, locale: Locale) => {
  const map = new Map<string, string | null>()
  for (const row of rows) if (row.locale === locale) map.set(row.key, row.value)
  return (key: MarketingKey) => map.get(key)
}

/** `listPages`: page × locale (live, missing keys, SEO live and draft, text drafts), with the OG image URLs. */
export const listPages = Effect.fn('listPages')(function* () {
  const db = yield* Db
  const [seo, texts, assets] = yield* db.use((d) =>
    d.batch([
      d.select().from(ps).limit(200),
      d
        .select({ key: st.key, locale: st.locale, value: st.value, hasDraft: st.draftValue })
        .from(st)
        .where(groupsWhere([...SEO_PAGES, 'shared']))
        .limit(5000),
      d
        .select({ id: schema.cmsAssets.id, r2Key: schema.cmsAssets.r2Key })
        .from(schema.cmsAssets)
        .innerJoin(ps, or(eq(ps.ogAssetId, schema.cmsAssets.id), eq(ps.draftOgAssetId, schema.cmsAssets.id)))
        .limit(400),
    ]),
  )
  const published = texts.filter((row) => row.value !== null)
  const pages = SEO_PAGES.map((pageKey): AdminPage => {
    const groupKeys = new Set<string>(keysOfGroup(pageKey))
    const locales = Object.fromEntries(
      LOCALES.map((locale) => {
        const row = seo.find((r) => r.pageKey === pageKey && r.locale === locale)
        const fields = (title: string | null | undefined, description: string | null | undefined, og: string | null | undefined): PageSeoFields => ({
          title: title ?? null,
          description: description ?? null,
          ogAssetId: og ?? null,
        })
        return [
          locale,
          {
            live: locale === 'en' || row?.live === true,
            missing: missingKeys(pageKey, locale, publishedLookup(published, locale)),
            seo: fields(row?.title, row?.description, row?.ogAssetId),
            draft: fields(row?.draftTitle, row?.draftDescription, row?.draftOgAssetId),
            publishedAt: row?.publishedAt == null ? null : toUnixSeconds(row.publishedAt),
            textDrafts: texts.filter((t) => t.locale === locale && t.hasDraft !== null && groupKeys.has(t.key)).length,
          },
        ]
      }),
    ) as AdminPage['locales']
    return {
      pageKey,
      path: pagePaths[pageKey],
      locales,
      defaults: { title: defaultOf(`${pageKey}.meta.title`), description: defaultOf(`${pageKey}.meta.description`) },
    }
  })
  return { pages, images: Object.fromEntries(assets.map((a) => [a.id, blogImagePath(a.r2Key)])) } satisfies AdminPageList
})

export interface PageSeoInput {
  readonly pageKey: string
  readonly locale: Locale
  readonly title: string | null
  readonly description: string | null
  readonly ogAssetId: string | null
}

/** `savePageSeoDraft`: the draft fields only; the page does not change. */
export const savePageSeoDraft = Effect.fn('savePageSeoDraft')(function* (input: PageSeoInput, caller: Caller) {
  const pageKey = yield* requirePage(input.pageKey)
  const title = blankToNull(input.title)
  const description = blankToNull(input.description)
  if ((title?.length ?? 0) > PAGE_SEO_LIMITS.title) return yield* new TextTooLong({ field: 'title', max: PAGE_SEO_LIMITS.title })
  if ((description?.length ?? 0) > PAGE_SEO_LIMITS.description) return yield* new TextTooLong({ field: 'description', max: PAGE_SEO_LIMITS.description })
  if (/[\u0000-\u001f\u007f]/.test(`${title ?? ''}${description ?? ''}`)) return yield* new ValidationError({ message: 'control characters in page SEO' })
  const db = yield* Db
  if (input.ogAssetId !== null) {
    const found = yield* db.use((d) => d.select({ id: schema.cmsAssets.id }).from(schema.cmsAssets).where(eq(schema.cmsAssets.id, input.ogAssetId ?? '')).limit(1))
    if (found.length === 0) return yield* new AssetUnavailable()
  }
  const updatedAt = fromUnixSeconds(yield* nowSeconds)
  const draft = { draftTitle: title, draftDescription: description, draftOgAssetId: input.ogAssetId, updatedAt, updatedByUserId: caller.userId }
  yield* runBatch((d) => [
    d.insert(ps).values({ pageKey, locale: input.locale, ...draft }).onConflictDoUpdate({ target: [ps.pageKey, ps.locale], set: draft }),
  ])
  return { saved: true }
})

const purgeAfter = (count: number) =>
  count === 0
    ? Effect.succeed(null)
    : drainCachePurges({ maxCalls: PUBLISH_MAX_CALLS }).pipe(
        Effect.catch((error) => Effect.logWarning('cms purge after page change failed').pipe(Effect.annotateLogs({ error: error._tag }), Effect.as(null))),
      )

/** `publishPageSeo(pageKey, locale)`: the draft fields become the live ones, with the purge rows, in one batch. */
export const publishPageSeo = Effect.fn('publishPageSeo')(function* (input: { readonly pageKey: string; readonly locale: Locale }, caller: Caller) {
  const pageKey = yield* requirePage(input.pageKey)
  const db = yield* Db
  const rows = yield* db.use((d) => d.select().from(ps).where(and(eq(ps.pageKey, pageKey), eq(ps.locale, input.locale))).limit(1))
  const row = rows[0]
  if (row === undefined) return { purgeTargets: 0, purge: null } satisfies PageChanged
  yield* requireConfigured
  const { siteUrl } = yield* AppConfig
  const locales = input.locale === 'en' ? LOCALES : [input.locale]
  const targets = affectedUrls(siteUrl, locales.map((locale) => ({ kind: 'pageTexts', pageKey, locale, liveChanged: false }) as const))
  const nowS = yield* nowSeconds
  const at = fromUnixSeconds(nowS)
  yield* runBatch((d) => [
    // Copied from the row at write time: a draft saved after the read is the one published.
    d
      .update(ps)
      .set({ title: sql`${ps.draftTitle}`, description: sql`${ps.draftDescription}`, ogAssetId: sql`${ps.draftOgAssetId}`, publishedAt: at, updatedAt: at, updatedByUserId: caller.userId })
      .where(and(eq(ps.pageKey, pageKey), eq(ps.locale, input.locale))),
    ...enqueuePurges(d, { targets, hostname: siteUrl.hostname, reason: 'page', now: nowS, subject: `${pageKey} · ${input.locale}` }),
  ])
  return { purgeTargets: targets.urls.length, purge: yield* purgeAfter(targets.urls.length) } satisfies PageChanged
})

/**
 * `setPageLive(pageKey, locale, live)`: opens or closes a page in a locale (§6.2). Opening needs every required key of
 * the page and of `shared` there (`TranslationIncomplete` lists the missing ones). `en` cannot be closed.
 */
export const setPageLive = Effect.fn('setPageLive')(function* (input: { readonly pageKey: string; readonly locale: Locale; readonly live: boolean }, caller: Caller) {
  const pageKey = yield* requirePage(input.pageKey)
  if (input.locale === 'en') return yield* new ValidationError({ message: 'en is always live' })
  const db = yield* Db
  const [rows, texts] = yield* db.use((d) =>
    d.batch([
      d.select({ live: ps.live }).from(ps).where(and(eq(ps.pageKey, pageKey), eq(ps.locale, input.locale))).limit(1),
      d
        .select({ key: st.key, locale: st.locale, value: st.value })
        .from(st)
        .where(and(eq(st.locale, input.locale), isNotNull(st.value), groupsWhere([pageKey, 'shared'])))
        .limit(2000),
    ]),
  )
  if ((rows[0]?.live ?? false) === input.live) return { purgeTargets: 0, purge: null } satisfies PageChanged
  if (input.live) {
    const missing = missingKeys(pageKey, input.locale, publishedLookup(texts, input.locale))
    if (missing.length > 0) return yield* new TranslationIncomplete({ missing })
  }
  yield* requireConfigured
  const { siteUrl } = yield* AppConfig
  const targets = affectedUrls(siteUrl, { kind: 'pageTexts', pageKey, locale: input.locale, liveChanged: true })
  const nowS = yield* nowSeconds
  const at = fromUnixSeconds(nowS)
  const set = { live: input.live, updatedAt: at, updatedByUserId: caller.userId }
  yield* runBatch((d) => [
    d.insert(ps).values({ pageKey, locale: input.locale, ...set, publishedAt: at }).onConflictDoUpdate({ target: [ps.pageKey, ps.locale], set: { ...set, publishedAt: at } }),
    ...enqueuePurges(d, { targets, hostname: siteUrl.hostname, reason: 'page-live', now: nowS, subject: `${pageKey} · ${input.locale} · ${input.live ? 'on' : 'off'}` }),
  ])
  return { purgeTargets: targets.urls.length, purge: yield* purgeAfter(targets.urls.length) } satisfies PageChanged
})
