import { Effect, type Layer, Schema } from 'effect'
import { LOCALES } from '#/i18n/locales'
import { type LegalPageResult, legalKinds } from '#/shared/legalTypes'
import { type AppError, LegalUnavailable } from '../errors'
import { getLegalDocument } from '../programs/cms/legalPublic'
import { AppConfig } from '../services/AppConfig'
import type { Db } from '../services/Db'

/** Highest version a URL may name; beyond it the page is 404 without a D1 read (the route checks the same limit). */
export const LEGAL_VERSION_MAX = 10_000

/**
 * Data of the public legal pages (`{-$locale}/legal/$kind`, `…/v/$version`), for the route's server function. Invalid
 * input is a 404 (decoded here with Schema, never in the client chunk); D1 or config failures are a 500 the route keeps
 * out of the edge cache. Logs carry the tag only.
 */
export const LegalInput = Schema.Struct({
  kind: Schema.Literals(legalKinds),
  locale: Schema.Literals(LOCALES),
  version: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: LEGAL_VERSION_MAX }))),
})

export const legalPage = (input: unknown, layer: Layer.Layer<Db | AppConfig, AppError>): Effect.Effect<LegalPageResult> =>
  Effect.gen(function* () {
    const decoded = yield* Schema.decodeUnknownEffect(LegalInput)(input).pipe(Effect.mapError(() => new LegalUnavailable()))
    const { siteUrl } = yield* AppConfig
    const data = yield* getLegalDocument(decoded.version === undefined ? { kind: decoded.kind, locale: decoded.locale } : { kind: decoded.kind, locale: decoded.locale, version: decoded.version })
    return { ok: true, siteOrigin: siteUrl.origin, data } satisfies LegalPageResult
  }).pipe(
    Effect.provide(layer),
    Effect.catch((error): Effect.Effect<LegalPageResult> =>
      error._tag === 'LegalUnavailable'
        ? Effect.succeed({ ok: false, status: 404 })
        : Effect.logError('legal page failed').pipe(Effect.annotateLogs({ tag: error._tag, operation: 'getLegalDocument' }), Effect.as<LegalPageResult>({ ok: false, status: 500 })),
    ),
  )
