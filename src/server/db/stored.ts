import { Effect, Schema } from 'effect'
import { isLocale, LOCALES, type Locale } from '#/i18n/locales'
import { StoredDataInvalid } from '../errors'

export interface StoredLocation {
  readonly table: string
  readonly column: string
}

/**
 * D1 output is a boundary too (A-F6): a JSON column or a JSON aggregate is decoded with its schema, never cast. A value
 * that does not decode is `StoredDataInvalid` (500), naming the table and column only.
 */
export const decodeStored =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, where: StoredLocation) =>
  (value: unknown): Effect.Effect<S['Type'], StoredDataInvalid> =>
    Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(() => new StoredDataInvalid(where)))

export const StoredLocale = Schema.Literals(LOCALES)

/** `json_group_array(locale)`: the locales of a post's rows. */
export const LocaleListJson = Schema.fromJsonString(Schema.Array(StoredLocale))

const StringListJson = Schema.fromJsonString(Schema.Array(Schema.String))
const LocalePairListJson = Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String])))

const warnSkipped = (where: StoredLocation) =>
  Effect.logWarning('skipped unknown stored locale').pipe(
    Effect.annotateLogs({ error: 'StoredDataInvalid', table: where.table, column: where.column }),
  )

/**
 * Decodes a `json_group_array(locale)` container and keeps known locales (`isLocale`), logging a warning (tag +
 * table/column only, never the skipped value) instead of failing the whole list page on one unknown locale.
 */
export const decodeStoredLocales =
  (where: StoredLocation) =>
  (value: unknown): Effect.Effect<ReadonlyArray<Locale>, StoredDataInvalid> =>
    Effect.gen(function* () {
      const raw = yield* decodeStored(StringListJson, where)(value)
      const known = raw.filter(isLocale)
      if (known.length !== raw.length) yield* warnSkipped(where)
      return known
    })

/**
 * Decodes a `json_group_array(json_array(locale, value))` container and keeps entries whose locale is known, logging a
 * warning (tag + table/column only, never the skipped value) instead of failing the whole post on one unknown alternate.
 */
export const decodeStoredLocalePairs =
  (where: StoredLocation) =>
  (value: unknown): Effect.Effect<ReadonlyArray<readonly [Locale, string]>, StoredDataInvalid> =>
    Effect.gen(function* () {
      const raw = yield* decodeStored(LocalePairListJson, where)(value)
      const known: Array<readonly [Locale, string]> = []
      for (const [locale, rest] of raw) {
        if (isLocale(locale)) known.push([locale, rest])
      }
      if (known.length !== raw.length) yield* warnSkipped(where)
      return known
    })
