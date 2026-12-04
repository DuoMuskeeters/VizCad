import { Effect, type Layer, Schema } from 'effect'
import { LOCALES } from '#/i18n/locales'
import { SEO_PAGES } from '#/shared/cmsTypes'
import type { PublicPageResult } from '#/shared/pageTypes'
import { type AppError, PageUnavailable } from '../errors'
import { getPublicPage } from '../programs/cms/pagesPublic'
import { AppConfig } from '../services/AppConfig'
import type { Db } from '../services/Db'

/**
 * Data of the CMS-driven marketing pages (landing, pricing, FAQ), for the route's server function. Invalid input is a
 * 404 (decoded here with Schema, never in the client chunk); D1 or config failures are a 500 the route keeps out of
 * the edge cache. Logs carry the tag only.
 */
export const PageInput = Schema.Struct({ pageKey: Schema.Literals(SEO_PAGES), locale: Schema.Literals(LOCALES) })

export const marketingPage = (input: unknown, layer: Layer.Layer<Db | AppConfig, AppError>): Effect.Effect<PublicPageResult> =>
  Effect.gen(function* () {
    const { pageKey, locale } = yield* Schema.decodeUnknownEffect(PageInput)(input).pipe(Effect.mapError(() => new PageUnavailable()))
    const { siteUrl } = yield* AppConfig
    const data = yield* getPublicPage(pageKey, locale)
    return { ok: true, siteOrigin: siteUrl.origin, data } satisfies PublicPageResult
  }).pipe(
    Effect.provide(layer),
    Effect.catch((error): Effect.Effect<PublicPageResult> =>
      error._tag === 'PageUnavailable'
        ? Effect.succeed({ ok: false, status: 404 })
        : Effect.logError('marketing page failed').pipe(Effect.annotateLogs({ tag: error._tag, operation: 'getPublicPage' }), Effect.as<PublicPageResult>({ ok: false, status: 500 })),
    ),
  )
