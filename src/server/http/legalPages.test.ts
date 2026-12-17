import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import type { Locale } from '#/i18n/locales'
import type { LegalKind } from '#/shared/legalTypes'
import * as schema from '../db/schema'
import { DbError } from '../errors'
import * as AppConfig from '../services/AppConfig'
import { Db as DbService } from '../services/Db'
import * as DbMemory from '../services/Db.memory'
import { LEGAL_VERSION_MAX, legalPage } from './legalPages'

const config = AppConfig.memory({ siteUrl: new URL('https://viz-cad.com') })
const notFound = { ok: false, status: 404 } as const

/** A published version, as publishLegal leaves it. */
const publish = (kind: LegalKind, locale: Locale, version: number) =>
  DbService.use((db) =>
    db.use((d) =>
      d.insert(schema.legalDocuments).values({
        id: `${kind}-${locale}-${version}`,
        kind,
        locale,
        version,
        title: 'Terms',
        contentMd: 'md',
        contentHtml: '<h2 id="a">A</h2>',
        effectiveAt: new Date(1_795_514_400_000),
        publishedAt: new Date(1_795_514_400_000),
        createdAt: new Date(1_795_514_400_000),
      }),
    ),
  )

describe('legal page results (docs/12 §8.2)', () => {
  it.effect('the page with the site origin; unpublished, wrong locale or missing version are 404 values', () =>
    Effect.gen(function* () {
      yield* publish('terms', 'en', 1)
      const layer = Layer.mergeAll(Layer.succeed(DbService, yield* DbService), config)
      const page = yield* legalPage({ kind: 'terms', locale: 'de' }, layer)
      assert.isTrue(page.ok)
      if (page.ok) {
        assert.strictEqual(page.siteOrigin, 'https://viz-cad.com')
        assert.strictEqual(page.data.contentLocale, 'en')
        assert.isAbove(page.data.description.length, 20)
      }
      assert.isTrue((yield* legalPage({ kind: 'terms', locale: 'en', version: 1 }, layer)).ok)
      assert.deepStrictEqual(yield* legalPage({ kind: 'terms', locale: 'en', version: 2 }, layer), notFound)
      assert.deepStrictEqual(yield* legalPage({ kind: 'terms', locale: 'de', version: 1 }, layer), notFound)
      assert.deepStrictEqual(yield* legalPage({ kind: 'privacy', locale: 'en' }, layer), notFound)
      assert.deepStrictEqual(yield* legalPage({ kind: 'kvkk', locale: 'en' }, layer), notFound)
    }).pipe(Effect.provide(DbMemory.memory)),
  )

  it.effect('hostile input is a 404 without a D1 read; a D1 failure is a 500', () =>
    Effect.gen(function* () {
      const noDb = Layer.mergeAll(Layer.succeed(DbService, DbService.of({ use: () => Effect.fail(new DbError({ cause: new Error('down') })) })), config)
      for (const input of [null, {}, { kind: 'bogus', locale: 'en' }, { kind: 'terms', locale: 'xx' }, { kind: 'terms', locale: 'en', version: 0 }, { kind: 'terms', locale: 'en', version: 1.5 }, { kind: 'terms', locale: 'en', version: LEGAL_VERSION_MAX + 1 }, { kind: 'terms', locale: 'en', version: '1' }])
        assert.deepStrictEqual(yield* legalPage(input, noDb), notFound)
      assert.deepStrictEqual(yield* legalPage({ kind: 'terms', locale: 'en' }, noDb), { ok: false, status: 500 })
    }),
  )
})
