/**
 * Acceptance of the legal documents at sign-up (docs/12 §8.3, Faz 6e). The sign-up form says "by creating an account
 * you accept the terms and the privacy policy"; once the account exists, one `legal_acceptances` row is written for
 * each of those documents that is in force (published), with its version, locale and time. A document not published
 * yet (privacy before Q9) gets no row. Google sign-up runs the same hook.
 *
 * The version accepted is the one the sign-up page linked: the latest published in the visitor's locale, or the English
 * one when that locale has none (the same fallback as the public page, §6.2). Called after the user row exists (an
 * Auth hook, not the SDK's batch); its own module so the auth chunk does not load the CMS programs.
 */
import { and, inArray, isNotNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import type { Locale } from '#/i18n/locales'
import { ACCEPTED_AT_SIGNUP, type LegalKind } from '#/shared/legalTypes'
import * as schema from '../db/schema'
import { Db } from '../services/Db'
import { fromUnixSeconds } from '../time'
import { nowSeconds } from './shared'

const ld = schema.legalDocuments

export interface Accepted {
  readonly kind: LegalKind
  readonly version: number
  readonly locale: Locale
}

/** The rows written (none when nothing is in force). Idempotent: a second call for the same versions writes nothing. */
export const recordSignupAcceptances = Effect.fn('recordSignupAcceptances')(function* (input: { readonly userId: string; readonly locale: Locale }) {
  const db = yield* Db
  const locales: ReadonlyArray<Locale> = input.locale === 'en' ? ['en'] : [input.locale, 'en']
  const rows = yield* db.use((d) =>
    d
      .select({ kind: ld.kind, locale: ld.locale, version: sql<number>`max(${ld.version})` })
      .from(ld)
      .where(and(isNotNull(ld.publishedAt), inArray(ld.kind, [...ACCEPTED_AT_SIGNUP]), inArray(ld.locale, [...locales])))
      .groupBy(ld.kind, ld.locale),
  )
  const accepted = ACCEPTED_AT_SIGNUP.flatMap((kind): ReadonlyArray<Accepted> => {
    const own = rows.find((row) => row.kind === kind && row.locale === input.locale) ?? rows.find((row) => row.kind === kind && row.locale === 'en')
    return own === undefined ? [] : [{ kind, version: Number(own.version), locale: own.locale }]
  })
  if (accepted.length === 0) return accepted
  const acceptedAt = fromUnixSeconds(yield* nowSeconds)
  yield* db.use((d) =>
    d
      .insert(schema.legalAcceptances)
      .values(accepted.map((row) => ({ userId: input.userId, ...row, acceptedAt })))
      .onConflictDoNothing(),
  )
  return accepted
})
