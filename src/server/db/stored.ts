import { Effect, Schema } from 'effect'
import { LOCALES } from '#/i18n/locales'
import { StoredDataInvalid } from '../errors'

/**
 * D1 output is a boundary too (A-F6): a JSON column or a JSON aggregate is decoded with its schema, never cast. A value
 * that does not decode is `StoredDataInvalid` (500), naming the table and column only.
 */
export const decodeStored =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, where: { readonly table: string; readonly column: string }) =>
  (value: unknown): Effect.Effect<S['Type'], StoredDataInvalid> =>
    Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(() => new StoredDataInvalid(where)))

export const StoredLocale = Schema.Literals(LOCALES)

/** `json_group_array(locale)`: the locales of a post's rows. */
export const LocaleListJson = Schema.fromJsonString(Schema.Array(StoredLocale))
