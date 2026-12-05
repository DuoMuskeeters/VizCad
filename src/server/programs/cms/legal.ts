/**
 * Legal documents behind `/api/cms` (docs/12 §1.3 `legal_documents`, §3.2 `listLegal`, `createLegalDraft`,
 * `saveLegalDraft`, `publishLegal`; §8.2; §9 "Yasal"; Faz 6e). Callers are platform admins.
 *
 * - **Versions.** A document is (`kind`, `locale`); each text is a numbered version. A published version never changes
 *   (this module refuses with `LegalImmutable`; the 0016 triggers refuse too). The next text is a new version: one
 *   unpublished draft at a time per document, started from the previous published text (or the seed DRAFT, K10).
 * - **Publishing** fills the controller placeholders from `legal.controller` (Settings), renders the markdown once and
 *   stores both, with `publishedAt` and the purge rows, in one batch. It is refused (`PublishBlocked`) while the text
 *   still carries the DRAFT notice or an open item (`draft-marker`), and for `privacy`/`kvkk` (or any text naming the
 *   controller) while `legal.controller` is unset (`no-controller`, Q9). Without purge config: `CacheError`, nothing written.
 */
import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import type { Locale } from '#/i18n/locales'
import { type AdminLegalDoc, type AdminLegalDraft, type AdminLegalList, EFFECTIVE_RANGE, LEGAL_LIMITS, type LegalKind, legalKinds, legalLocalesOf, type LegalPreview, type LegalPublished } from '#/shared/legalTypes'
import { paths } from '#/shared/marketingRoutes'
import { affectedUrls } from '../../cms/affectedUrls'
import { fillController, hasDraftMarker, legalToc, needsController } from '../../cms/legal'
import { seedDraft } from '../../cms/legalDrafts'
import * as schema from '../../db/schema'
import { ContentConflict, LegalImmutable, LegalUnavailable, PublishBlocked, TextTooLong, ValidationError } from '../../errors'
import { AppConfig } from '../../services/AppConfig'
import { Db } from '../../services/Db'
import { fromUnixSeconds, toUnixSeconds } from '../../time'
import { drainCachePurges, enqueuePurges, PUBLISH_MAX_CALLS } from '../cachePurges'
import type { Caller } from '../shared'
import { guard, newId, nowSeconds, runBatch } from '../shared'
import { requireConfigured } from './cache'
import { renderForStorage } from './posts'
import { getSettings } from './settings'

const ld = schema.legalDocuments
const DAY = 86_400

const bytes = (value: string) => new TextEncoder().encode(value).length

type DraftRow = Pick<typeof ld.$inferSelect, 'id' | 'kind' | 'locale' | 'version' | 'title' | 'contentMd' | 'changeSummary' | 'effectiveAt' | 'createdAt'>

const draftView = (row: DraftRow): AdminLegalDraft => ({
  id: row.id,
  kind: row.kind,
  locale: row.locale,
  version: row.version,
  title: row.title,
  contentMd: row.contentMd,
  changeSummary: row.changeSummary,
  effectiveAt: toUnixSeconds(row.effectiveAt),
  createdAt: toUnixSeconds(row.createdAt),
  marked: hasDraftMarker(row.contentMd),
  needsController: needsController(row.kind, row.contentMd),
})

const draftColumns = {
  id: ld.id,
  kind: ld.kind,
  locale: ld.locale,
  version: ld.version,
  title: ld.title,
  contentMd: ld.contentMd,
  changeSummary: ld.changeSummary,
  effectiveAt: ld.effectiveAt,
  createdAt: ld.createdAt,
}

const requireDocument = (kind: LegalKind, locale: Locale) =>
  legalLocalesOf(kind).includes(locale) ? Effect.void : Effect.fail(new LegalUnavailable())

/** `listLegal`: every document × locale (kvkk only `tr`) with its published versions and its draft. */
export const listLegal = Effect.fn('listLegal')(function* () {
  const db = yield* Db
  const [published, drafts] = yield* db.use((d) =>
    d.batch([
      d
        .select({ kind: ld.kind, locale: ld.locale, version: ld.version, effectiveAt: ld.effectiveAt, publishedAt: ld.publishedAt, changeSummary: ld.changeSummary })
        .from(ld)
        .where(isNotNull(ld.publishedAt))
        .orderBy(desc(ld.version))
        .limit(2000),
      d.select(draftColumns).from(ld).where(isNull(ld.publishedAt)).orderBy(asc(ld.version)).limit(100),
    ]),
  )
  const { settings } = yield* getSettings()
  const docs = legalKinds.flatMap((kind) =>
    legalLocalesOf(kind).map((locale): AdminLegalDoc => {
      const draft = drafts.find((row) => row.kind === kind && row.locale === locale)
      return {
        kind,
        locale,
        versions: published
          .filter((row) => row.kind === kind && row.locale === locale)
          .map((row) => ({
            version: row.version,
            effectiveAt: toUnixSeconds(row.effectiveAt),
            publishedAt: row.publishedAt === null ? 0 : toUnixSeconds(row.publishedAt),
            changeSummary: row.changeSummary,
          })),
        draft: draft === undefined ? null : draftView(draft),
      }
    }),
  )
  return { docs, controllerSet: settings.legalController !== null } satisfies AdminLegalList
})

/** The draft of a document, if there is one. */
const findDraft = (kind: LegalKind, locale: Locale) =>
  Db.use((db) => db.use((d) => d.select(draftColumns).from(ld).where(and(eq(ld.kind, kind), eq(ld.locale, locale), isNull(ld.publishedAt))).limit(1))).pipe(
    Effect.map((rows) => rows[0]),
  )

/**
 * `createLegalDraft(kind, locale)`: the next version as a draft, starting from the latest published text (or the
 * seed DRAFT for a first version). A document has one draft at a time: an existing draft is returned as it is.
 */
export const createLegalDraft = Effect.fn('createLegalDraft')(function* (input: { readonly kind: LegalKind; readonly locale: Locale }, caller: Caller) {
  yield* requireDocument(input.kind, input.locale)
  const existing = yield* findDraft(input.kind, input.locale)
  if (existing !== undefined) return draftView(existing)
  const db = yield* Db
  const [latest] = yield* db.use((d) =>
    d
      .select({ version: ld.version, title: ld.title, contentMd: ld.contentMd, publishedAt: ld.publishedAt })
      .from(ld)
      .where(and(eq(ld.kind, input.kind), eq(ld.locale, input.locale)))
      .orderBy(desc(ld.version))
      .limit(1),
  )
  const start = latest !== undefined && latest.publishedAt !== null ? { title: latest.title, contentMd: latest.contentMd } : seedDraft(input.kind, input.locale)
  const nowS = yield* nowSeconds
  const row: DraftRow = {
    id: yield* newId,
    kind: input.kind,
    locale: input.locale,
    version: (latest?.version ?? 0) + 1,
    title: start.title,
    contentMd: start.contentMd,
    changeSummary: null,
    // The day the draft starts; the editor sets the real date.
    effectiveAt: fromUnixSeconds(Math.floor(nowS / DAY) * DAY),
    createdAt: fromUnixSeconds(nowS),
  }
  // Two admins creating at once: the version is unique per document, the second one reloads.
  yield* runBatch((d) => [d.insert(ld).values({ ...row, contentHtml: '', createdByUserId: caller.userId })], [
    ['legal_documents_kind_locale_version_uq', () => new ContentConflict()],
  ])
  return draftView(row)
})

export interface LegalDraftInput {
  readonly id: string
  readonly title: string
  readonly contentMd: string
  readonly changeSummary: string | null
  /** Unix seconds. */
  readonly effectiveAt: number
}

/** Title and change summary are one line each. */
const CONTROL = /[\u0000-\u001f\u007f]/

/** The draft row by id; a published row is `LegalImmutable`, a missing one `LegalUnavailable`. */
const loadDraft = Effect.fnUntraced(function* (id: string) {
  const db = yield* Db
  const [row] = yield* db.use((d) => d.select({ ...draftColumns, publishedAt: ld.publishedAt }).from(ld).where(eq(ld.id, id)).limit(1))
  if (row === undefined) return yield* new LegalUnavailable()
  if (row.publishedAt !== null) return yield* new LegalImmutable()
  return row
})

/** `saveLegalDraft`: title, text, change summary and effective date of a draft. A published version never changes. */
export const saveLegalDraft = Effect.fn('saveLegalDraft')(function* (input: LegalDraftInput) {
  const row = yield* loadDraft(input.id)
  const title = input.title.trim()
  const changeSummary = input.changeSummary === null || input.changeSummary.trim() === '' ? null : input.changeSummary.trim()
  if (title.length > LEGAL_LIMITS.title) return yield* new TextTooLong({ field: 'title', max: LEGAL_LIMITS.title })
  if ((changeSummary?.length ?? 0) > LEGAL_LIMITS.changeSummary) return yield* new TextTooLong({ field: 'changeSummary', max: LEGAL_LIMITS.changeSummary })
  if (bytes(input.contentMd) > LEGAL_LIMITS.contentMd) return yield* new TextTooLong({ field: 'contentMd', max: LEGAL_LIMITS.contentMd })
  if (CONTROL.test(`${title}${changeSummary ?? ''}`)) return yield* new ValidationError({ message: 'control characters in legal fields' })
  if (!Number.isInteger(input.effectiveAt) || input.effectiveAt < EFFECTIVE_RANGE.min || input.effectiveAt > EFFECTIVE_RANGE.max)
    return yield* new ValidationError({ message: 'effectiveAt out of range' })
  const db = yield* Db
  const set = { title, contentMd: input.contentMd, changeSummary, effectiveAt: fromUnixSeconds(input.effectiveAt) }
  // Only while unpublished: a publish that landed after the read leaves the row as published.
  const updated = yield* db.use((d) => d.update(ld).set(set).where(and(eq(ld.id, row.id), isNull(ld.publishedAt))).returning({ id: ld.id }))
  if (updated.length === 0) return yield* new LegalImmutable()
  return draftView({ ...row, ...set })
})

/** `discardLegalDraft`: removes an unpublished draft (a published version cannot be deleted). */
export const discardLegalDraft = Effect.fn('discardLegalDraft')(function* (input: { readonly id: string }) {
  const row = yield* loadDraft(input.id)
  const db = yield* Db
  const gone = yield* db.use((d) => d.delete(ld).where(and(eq(ld.id, row.id), isNull(ld.publishedAt))).returning({ id: ld.id }))
  if (gone.length === 0) return yield* new LegalImmutable()
  return { discarded: true }
})

/** The text as it will be published: controller placeholders filled when the controller is set. */
const publishText = Effect.fnUntraced(function* (kind: LegalKind, contentMd: string) {
  const { settings } = yield* getSettings()
  const controller = settings.legalController
  return { contentMd: controller === null ? contentMd : fillController(contentMd, controller), controller, needed: needsController(kind, contentMd) }
})

/** `previewLegal(id)`: the draft rendered by the server's renderer, as the public page will show it (§7.2). */
export const previewLegal = Effect.fn('previewLegal')(function* (input: { readonly id: string }) {
  const row = yield* loadDraft(input.id)
  const text = yield* publishText(row.kind, row.contentMd)
  const rendered = yield* renderForStorage(text.contentMd, row.locale)
  return {
    title: row.title,
    contentHtml: rendered.html,
    toc: legalToc(rendered.html),
    version: row.version,
    effectiveAt: toUnixSeconds(row.effectiveAt),
    controllerFilled: text.controller !== null,
  } satisfies LegalPreview
})

/**
 * `publishLegal(id)`: the draft becomes the document's current version, irreversibly. Refused while the DRAFT notice or
 * an open item is in the text, while the controller is missing for a text that needs it, for an empty title or text, or
 * an effective date before the previous version's.
 */
export const publishLegal = Effect.fn('publishLegal')(function* (input: { readonly id: string }) {
  const row = yield* loadDraft(input.id)
  const missing = [...(row.title.trim() === '' ? ['title'] : []), ...(row.contentMd.trim() === '' ? ['contentMd'] : [])]
  if (missing.length > 0) return yield* new PublishBlocked({ reason: 'invalid-fields', fields: missing })
  if (hasDraftMarker(row.contentMd)) return yield* new PublishBlocked({ reason: 'draft-marker' })
  const text = yield* publishText(row.kind, row.contentMd)
  if (text.needed && text.controller === null) return yield* new PublishBlocked({ reason: 'no-controller' })
  const db = yield* Db
  const [previous] = yield* db.use((d) =>
    d
      .select({ effectiveAt: ld.effectiveAt })
      .from(ld)
      .where(and(eq(ld.kind, row.kind), eq(ld.locale, row.locale), isNotNull(ld.publishedAt)))
      .orderBy(desc(ld.version))
      .limit(1),
  )
  const nowS = yield* nowSeconds
  // The highest published version is the one in force (public page, sign-up acceptance): a future effective date would
  // make it current before it applies. Publish on or after the effective date instead.
  if ((previous !== undefined && row.effectiveAt.getTime() < previous.effectiveAt.getTime()) || toUnixSeconds(row.effectiveAt) > nowS)
    return yield* new PublishBlocked({ reason: 'invalid-fields', fields: ['effectiveAt'] })
  const rendered = yield* renderForStorage(text.contentMd, row.locale)
  yield* requireConfigured
  const { siteUrl } = yield* AppConfig
  const targets = affectedUrls(siteUrl, { kind: 'legal', legalKind: row.kind, locale: row.locale, first: previous === undefined, version: row.version })
  yield* runBatch((d) => [
    // The text published is the text that was read: a save in between makes the batch fail instead of being overwritten.
    guard(d, sql`EXISTS (SELECT 1 FROM ${ld} WHERE ${ld.id} = ${row.id} AND ${ld.publishedAt} IS NULL AND ${ld.contentMd} = ${row.contentMd} AND ${ld.title} = ${row.title} AND ${ld.effectiveAt} = ${toUnixSeconds(row.effectiveAt)})`),
    d
      .update(ld)
      .set({ contentMd: text.contentMd, contentHtml: rendered.html, publishedAt: fromUnixSeconds(nowS) })
      .where(and(eq(ld.id, row.id), isNull(ld.publishedAt))),
    ...enqueuePurges(d, { targets, hostname: siteUrl.hostname, reason: 'legal', now: nowS, subject: `${row.kind} · ${row.locale} · v${row.version}` }),
  ]).pipe(
    Effect.catchTag('WriteConflict', () =>
      loadDraft(row.id).pipe(Effect.andThen(Effect.fail(new ContentConflict()))),
    ),
  )
  const purge = yield* drainCachePurges({ maxCalls: PUBLISH_MAX_CALLS }).pipe(
    Effect.catch((error) => Effect.logWarning('cms purge after legal publish failed').pipe(Effect.annotateLogs({ error: error._tag }), Effect.as(null))),
  )
  return { path: paths.legal(row.locale, row.kind), version: row.version, purgeTargets: targets.urls.length, purge } satisfies LegalPublished
})
