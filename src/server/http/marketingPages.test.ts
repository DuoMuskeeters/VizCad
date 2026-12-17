import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { ConfigError } from '../errors'
import * as AppConfig from '../services/AppConfig'
import * as DbMemory from '../services/Db.memory'
import { marketingPage } from './marketingPages'

const layer = Layer.mergeAll(DbMemory.memory, AppConfig.memory())
const failing = Layer.mergeAll(DbMemory.memory, Layer.effect(AppConfig.AppConfig, Effect.fail(new ConfigError({ message: 'x' }))))

describe('marketingPage', () => {
  it.effect('returns the page with the site origin', () =>
    Effect.gen(function* () {
      const result = yield* marketingPage({ pageKey: 'faq', locale: 'tr' }, layer)
      assert.isTrue(result.ok)
      if (result.ok) {
        assert.strictEqual(result.siteOrigin, 'https://vizcad.test')
        assert.strictEqual(result.data.contentLocale, 'en')
        assert.strictEqual(result.data.texts['faq.title'], 'Frequently asked questions')
      }
    }))

  it.effect('invalid input is 404 without a D1 read; a failing layer is 500', () =>
    Effect.gen(function* () {
      for (const input of [{ pageKey: 'blog', locale: 'en' }, { pageKey: 'faq', locale: 'xx' }, null, 'faq']) {
        assert.deepStrictEqual(yield* marketingPage(input, layer), { ok: false, status: 404 })
      }
      assert.deepStrictEqual(yield* marketingPage({ pageKey: 'faq', locale: 'en' }, failing), { ok: false, status: 500 })
    }))
})
