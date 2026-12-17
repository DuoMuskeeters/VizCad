/**
 * Site texts behind `/api/cms` (docs/12 §3.2 `listSiteTexts`, `saveTextDrafts`, `publishTexts`, `discardTextDrafts`;
 * §5.3). Callers are platform admins (http/cms.ts checks `canManageContent` first).
 *
 * - **Draft, then publish.** A save writes `draftValue` only; the live page does not change. Publishing a page group
 *   in one locale moves every draft of that group to `value` in one batch, with the purge rows, so many changes cost
 *   one purge. Discarding drops the group's drafts.
 * - **Values.** Keys must be in the code registry (`UnknownTextKey`), within the key's limit (`TextTooLong`) and use the
 *   English default's `{parameters}` (`PlaceholderMismatch`). An empty draft resets the key to its default on publish
 *   (the row goes), except for hideable keys (FAQ), where an empty value hides the item in that locale.
 * - **Purge.** `shared` texts purge the host (on every page). A page group purges that page in the locale; an English
 *   change purges the page in every locale, because closed locales and missing translations show English. Without
 *   purge config, publishing is `CacheError` before any write (docs/12 rule 2).
 */
import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { Effect } from 'effect'
import {
  codeText,
  isMarketingKey,
  isRequired,
  keysOfGroup,
  marketingKeys,
  type MarketingKey,
  placeholdersOf,
  resolveText,
  samePlaceholders,
  textDef,
  type TextGroup,
} from '#/i18n/marketing'
import { type AdminTextList, type AdminTextRow, SEO_PAGES, type TextsPublished } from '#/shared/cmsTypes'
import { LOCALES, type Locale } from '#/shared/marketingRoutes'
import { affectedUrls, type ContentChange } from '../../cms/affectedUrls'
import * as schema from '../../db/schema'
import { PlaceholderMismatch, TextTooLong, TranslationIncomplete, UnknownTextKey, ValidationError } from '../../errors'
import { AppConfig } from '../../services/AppConfig'
import { Db } from '../../services/Db'
import { fromUnixSeconds, toUnixSeconds } from '../../time'
import { drainCachePurges, enqueuePurges, PUBLISH_MAX_CALLS } from '../cachePurges'
import type { Caller } from '../shared'
import { nowSeconds, runBatch } from '../shared'
import { requireConfigured } from './cache'
import { groupsWhere } from './pagesPublic'
import { isOneOf } from '#/shared/domain'

const st = schema.siteTexts

const seconds = (date: Date | null) => (date === null ? null : toUnixSeconds(date))

/** `listSiteTexts`: every registered key (of one group, when given) in one locale, with English beside it. */
export const listSiteTexts = Effect.fn('listSiteTexts')(function* (input: { readonly locale: Locale; readonly group?: TextGroup | undefined }) {
  const db = yield* Db
  const keys = input.group === undefined ? marketingKeys : keysOfGroup(input.group)
  const rows = yield* db.use((d) =>
    d
      .select()
      .from(st)
      .where(and(inArray(st.locale, input.locale === 'en' ? ['en'] : [input.locale, 'en']), input.group === undefined ? undefined : groupsWhere([input.group])))
      .limit(2000),
  )
  const find = (key: string, locale: Locale) => rows.find((row) => row.key === key && row.locale === locale)
  return {
    locale: input.locale,
    rows: keys.map((key): AdminTextRow => {
      const def = textDef(key)
      const own = find(key, input.locale)
      const en = find(key, 'en')
      const code = codeText(key, input.locale) ?? null
      const live = own?.value ?? null
      const hasValue = live !== null || code !== null
      return {
        key,
        group: def.group,
        max: def.max,
        required: def.required !== false,
        hideable: def.hideable === true,
        placeholders: placeholdersOf(def.en),
        english: resolveText(key, 'en', { en: en?.value ?? null }),
        code: input.locale === 'en' ? def.en : code,
        live,
        draft: own?.draftValue ?? null,
        publishedAt: seconds(own?.publishedAt ?? null),
        stale: input.locale !== 'en' && live !== null && own?.publishedAt != null && en?.publishedAt != null && en.publishedAt > own.publishedAt,
        missing: input.locale !== 'en' && def.required !== false && !hasValue,
      }
    }),
  } satisfies AdminTextList
})

export interface TextDraft {
  readonly key: string
  readonly locale: Locale
  /** The new value; null drops the key's draft. */
  readonly value: string | null
}

const checkDraft = Effect.fnUntraced(function* (draft: TextDraft) {
  if (!isMarketingKey(draft.key)) return yield* new UnknownTextKey({ key: draft.key })
  const key: MarketingKey = draft.key
  if (draft.value === null) return { key, locale: draft.locale, value: null }
  // Plain text on one line or a few: trimmed ends, no control characters other than line breaks.
  const value = draft.value.trim()
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(value)) return yield* new ValidationError({ message: 'control characters in text' })
  if (value.length > textDef(key).max) return yield* new TextTooLong({ field: key, max: textDef(key).max })
  // '' is a reset (or a hidden FAQ item), never a parameter problem.
  if (value !== '' && !samePlaceholders(key, value)) return yield* new PlaceholderMismatch({ key })
  return { key, locale: draft.locale, value }
})

/** `saveTextDrafts`: up to 200 drafts in one batch. Nothing goes live and nothing is purged. */
export const saveTextDrafts = Effect.fn('saveTextDrafts')(function* (input: { readonly drafts: ReadonlyArray<TextDraft> }, caller: Caller) {
  const checked = yield* Effect.forEach(input.drafts, checkDraft)
  if (checked.length === 0) return { saved: 0 }
  const updatedAt = fromUnixSeconds(yield* nowSeconds)
  yield* runBatch((d) =>
    checked.flatMap(({ key, locale, value }): Array<BatchItem<'sqlite'>> =>
      value === null
        ? [
            d.update(st).set({ draftValue: null, updatedAt, updatedByUserId: caller.userId }).where(and(eq(st.key, key), eq(st.locale, locale))),
            d.delete(st).where(and(eq(st.key, key), eq(st.locale, locale), isNull(st.value), isNull(st.draftValue))),
          ]
        : [
            d
              .insert(st)
              .values({ key, locale, draftValue: value, updatedAt, updatedByUserId: caller.userId })
              .onConflictDoUpdate({ target: [st.key, st.locale], set: { draftValue: value, updatedAt, updatedByUserId: caller.userId } }),
          ],
    ),
  )
  return { saved: checked.length }
})

/** The purge changes of a text group in a locale (see the module note). */
export const textChanges = (group: TextGroup, locale: Locale): ReadonlyArray<ContentChange> => {
  if (group === 'shared') return [{ kind: 'sharedTexts' }]
  const page = SEO_PAGES.find((p) => p === group)
  if (page === undefined) return [{ kind: 'pageTexts', pageKey: group === 'blog' ? 'blog' : 'legal', locale, liveChanged: false }]
  const locales = locale === 'en' ? LOCALES : [locale]
  return locales.map((l) => ({ kind: 'pageTexts', pageKey: page, locale: l, liveChanged: false }))
}

const purgeAfter = (count: number, host: boolean) =>
  count === 0 && !host
    ? Effect.succeed(null)
    : drainCachePurges({ maxCalls: PUBLISH_MAX_CALLS }).pipe(
        Effect.catch((error) => Effect.logWarning('cms purge after text publish failed').pipe(Effect.annotateLogs({ error: error._tag }), Effect.as(null))),
      )

/**
 * `publishTexts(group, locale)`: every draft of the group in the locale goes live in one batch. Values are copied in
 * SQL from the row's current draft, so a draft changed after the read is the one published (never a lost update).
 */
export const publishTexts = Effect.fn('publishTexts')(function* (input: { readonly group: TextGroup; readonly locale: Locale }, caller: Caller) {
  const db = yield* Db
  const keys = keysOfGroup(input.group)
  const drafts = yield* db.use((d) =>
    d.select({ key: st.key }).from(st).where(and(eq(st.locale, input.locale), isNotNull(st.draftValue), groupsWhere([input.group]))),
  )
  const known = drafts.map((row) => row.key).filter(isOneOf(keys))
  if (known.length === 0) return { published: 0, purgeTargets: 0, host: false, purge: null } satisfies TextsPublished
  // An empty draft deletes the row; in a live locale a required key without a code translation would then show English
  // on an indexable page (§6.2). Refuse it like setPageLive refuses an incomplete page.
  if (input.locale !== 'en') {
    const emptied = yield* db.use((d) =>
      d.select({ key: st.key }).from(st).where(and(eq(st.locale, input.locale), eq(st.draftValue, ''), groupsWhere([input.group]))),
    )
    const missing = emptied
      .map((row) => row.key)
      .filter((key): key is MarketingKey => isMarketingKey(key) && textDef(key).hideable !== true && isRequired(key) && !codeText(key, input.locale))
    if (missing.length > 0) {
      const pages = input.group === 'shared' ? SEO_PAGES : SEO_PAGES.filter((page) => page === input.group)
      const live =
        pages.length === 0
          ? []
          : yield* db.use((d) =>
              d
                .select({ pageKey: schema.pageSeo.pageKey })
                .from(schema.pageSeo)
                .where(and(eq(schema.pageSeo.locale, input.locale), eq(schema.pageSeo.live, true), inArray(schema.pageSeo.pageKey, [...pages])))
                .limit(1),
            )
      if (live.length > 0) return yield* new TranslationIncomplete({ missing })
    }
  }
  yield* requireConfigured
  const { siteUrl } = yield* AppConfig
  const targets = affectedUrls(siteUrl, textChanges(input.group, input.locale))
  const nowS = yield* nowSeconds
  const at = fromUnixSeconds(nowS)
  // Only the drafted keys go into `IN (...)`: binding the whole group would pass D1's 100-parameter limit once a group
  // grows. A draft saved after the read above waits for the next publish.
  const drafted = known.filter(isMarketingKey)
  const hideable = drafted.filter((key) => textDef(key).hideable === true)
  const plain = drafted.filter((key) => textDef(key).hideable !== true)
  const here = and(eq(st.locale, input.locale), isNotNull(st.draftValue))
  const set = { value: sql`${st.draftValue}`, draftValue: null, publishedAt: at, updatedAt: at, updatedByUserId: caller.userId }
  yield* runBatch((d) => [
    // An empty draft of a plain key resets it to the default: the row goes.
    ...(plain.length === 0 ? [] : [d.delete(st).where(and(here, inArray(st.key, plain), eq(st.draftValue, '')))]),
    ...(plain.length === 0 ? [] : [d.update(st).set(set).where(and(here, inArray(st.key, plain), ne(st.draftValue, '')))]),
    ...(hideable.length === 0 ? [] : [d.update(st).set(set).where(and(here, inArray(st.key, hideable)))]),
    ...enqueuePurges(d, { targets, hostname: siteUrl.hostname, reason: 'texts', now: nowS, subject: `${input.group} · ${input.locale}` }),
  ])
  return { published: known.length, purgeTargets: targets.urls.length, host: targets.host, purge: yield* purgeAfter(targets.urls.length, targets.host) } satisfies TextsPublished
})

/** `discardTextDrafts(group, locale)`: drops the group's drafts in the locale; rows left with nothing are removed. */
export const discardTextDrafts = Effect.fn('discardTextDrafts')(function* (input: { readonly group: TextGroup; readonly locale: Locale }) {
  const group = groupsWhere([input.group])
  yield* runBatch((d) => [
    d.update(st).set({ draftValue: null }).where(and(eq(st.locale, input.locale), isNotNull(st.draftValue), group)),
    d.delete(st).where(and(eq(st.locale, input.locale), isNull(st.value), isNull(st.draftValue), group)),
  ])
  return { discarded: true }
})
