/**
 * Public legal pages (docs/12 §3.1 `getLegalDocument`, §8.2, Faz 6e) and their sitemap rows. Oturumsuz, edge cached.
 *
 * - `/legal/{kind}` shows the latest published version in the URL's locale. A locale without its own version shows the
 *   English one (§6.2: canonical `en`, no hreflang, `<main lang="en">`); `kvkk` exists only in `tr`.
 * - `/legal/{kind}/v/{n}` shows published version `n` of that locale exactly (no fallback): read only, noindex.
 * - One `db.batch`, two queries: every published version's summary (small rows), and the text of the candidate rows.
 */
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import type { Locale } from '#/i18n/locales'
import { type LegalDocumentView, type LegalKind, legalKinds, legalLocalesOf, type LegalVersionSummary } from '#/shared/legalTypes'
import { LEGAL_DESCRIPTIONS } from '#/shared/legalTitles'
import { paths } from '#/shared/marketingRoutes'
import { legalToc } from '../../cms/legal'
import * as schema from '../../db/schema'
import { LegalUnavailable } from '../../errors'
import { Db } from '../../services/Db'
import { toUnixSeconds } from '../../time'

const ld = schema.legalDocuments
/** No later published version of the same document exists: the row is the current one. */
const isCurrent = sql`NOT EXISTS (SELECT 1 FROM "legal_documents" AS "later" WHERE "later"."kind" = "legal_documents"."kind" AND "later"."locale" = "legal_documents"."locale" AND "later"."publishedAt" IS NOT NULL AND "later"."version" > "legal_documents"."version")`

export const getLegalDocument = Effect.fn('getLegalDocument')(function* (input: { readonly kind: LegalKind; readonly locale: Locale; readonly version?: number }) {
  const { kind, locale, version } = input
  if (!legalLocalesOf(kind).includes(locale)) return yield* new LegalUnavailable()
  const archived = version !== undefined
  const db = yield* Db
  const [summaries, texts] = yield* db.use((d) =>
    d.batch([
      d
        .select({ kind: ld.kind, locale: ld.locale, version: ld.version, effectiveAt: ld.effectiveAt, publishedAt: ld.publishedAt, changeSummary: ld.changeSummary })
        .from(ld)
        .where(isNotNull(ld.publishedAt))
        .orderBy(desc(ld.version))
        .limit(2000),
      d
        .select({ locale: ld.locale, version: ld.version, title: ld.title, contentHtml: ld.contentHtml })
        .from(ld)
        .where(
          and(
            eq(ld.kind, kind),
            isNotNull(ld.publishedAt),
            archived ? and(eq(ld.locale, locale), eq(ld.version, version)) : and(inArray(ld.locale, locale === 'en' ? ['en'] : [locale, 'en']), isCurrent),
          ),
        )
        .limit(2),
    ]),
  )
  const text = texts.find((row) => row.locale === locale) ?? (archived ? undefined : texts.find((row) => row.locale === 'en'))
  if (text === undefined) return yield* new LegalUnavailable()
  const contentLocale = text.locale
  const summary = (row: (typeof summaries)[number]): LegalVersionSummary => ({
    version: row.version,
    effectiveAt: toUnixSeconds(row.effectiveAt),
    publishedAt: row.publishedAt === null ? 0 : toUnixSeconds(row.publishedAt),
    changeSummary: row.changeSummary,
  })
  const versions = summaries.filter((row) => row.kind === kind && row.locale === contentLocale).map(summary)
  const current = versions.find((row) => row.version === text.version)
  if (current === undefined) return yield* new LegalUnavailable()
  const ownLocales = legalLocalesOf(kind).filter((l) => summaries.some((row) => row.kind === kind && row.locale === l))
  const readable = (l: Locale) => (k: LegalKind) =>
    legalLocalesOf(k).includes(l) && summaries.some((row) => row.kind === k && (row.locale === l || (row.locale === 'en' && legalLocalesOf(k).includes('en'))))
  return {
    kind,
    locale,
    contentLocale,
    version: text.version,
    title: text.title,
    description: LEGAL_DESCRIPTIONS[kind][contentLocale],
    contentHtml: text.contentHtml,
    toc: legalToc(text.contentHtml),
    effectiveAt: current.effectiveAt,
    publishedAt: current.publishedAt,
    changeSummary: current.changeSummary,
    versions,
    // An archive page and a fallback page have no alternates (no hreflang; canonical is the page or the `en` page).
    alternates: archived ? {} : Object.fromEntries(ownLocales.map((l) => [l, paths.legal(l, kind)])),
    documents: archived ? [] : legalKinds.filter(readable(locale)),
    archived,
  } satisfies LegalDocumentView
})

export interface SitemapLegal {
  readonly kind: LegalKind
  /** Locales with their own published version → Unix seconds of the latest publish there. */
  readonly lastmod: Readonly<Partial<Record<Locale, number>>>
}

/** Published documents for the sitemaps and llms.txt (§6.4): one query. Fallback pages are never listed. */
export const sitemapLegal = Effect.gen(function* () {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d
      .select({ kind: ld.kind, locale: ld.locale, publishedAt: sql<number>`max(${ld.publishedAt})` })
      .from(ld)
      .where(isNotNull(ld.publishedAt))
      .groupBy(ld.kind, ld.locale)
      .limit(100),
  )
  return legalKinds.flatMap((kind): ReadonlyArray<SitemapLegal> => {
    const own = rows.filter((row) => row.kind === kind && legalLocalesOf(kind).includes(row.locale))
    return own.length === 0 ? [] : [{ kind, lastmod: Object.fromEntries(own.map((row) => [row.locale, Number(row.publishedAt)])) }]
  })
})
