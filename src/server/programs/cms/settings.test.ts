import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import { SETTINGS_LIMITS, type SiteSettings } from '#/shared/cmsTypes'
import * as schema from '../../db/schema'
import * as AppConfig from '../../services/AppConfig'
import { type Cache, CachePurges, memoryWith, type MemoryOptions } from '../../services/Cache'
import { Db } from '../../services/Db'
import * as DbMemory from '../../services/Db.memory'
import * as Storage from '../../services/Storage'
import { pngBytes } from '../../testing/cmsImages'
import { caller, seedUser, T0 } from '../../testing/fixtures'
import { contactRecipient } from '../contact'
import { deleteAsset, uploadAsset } from './assets'
import { decodeSettings, getSettings, saveSettings } from './settings'

const layer = (cache: MemoryOptions) => Layer.mergeAll(DbMemory.memory, memoryWith(cache), Storage.memory).pipe(Layer.provideMerge(AppConfig.memory()))
const run = <A, E, R extends Db | CachePurges | Cache | Storage.Storage | Storage.MemoryStorageControl | AppConfig.AppConfig>(body: Effect.Effect<A, E, R>, cache: MemoryOptions = {}) =>
  TestClock.setTime(T0 * 1000).pipe(Effect.andThen(seedUser('ada')), Effect.andThen(body), Effect.provide(layer(cache)))

const admin = caller('ada')
const tagOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.flip, Effect.map((e) => e._tag))
const empty: SiteSettings = { legalName: null, sameAs: [], logoAssetId: null, contactRecipient: null, defaultOg: {}, legalController: null }
const stored = Db.use((db) => db.use((d) => d.select().from(schema.siteSettings).all())).pipe(Effect.map((r) => Object.fromEntries(r.map((x) => [x.key, x.value]))))

describe('saveSettings / getSettings', () => {
  it.effect('stores typed values as JSON, removes unset keys, purges the host', () =>
    run(Effect.gen(function* () {
      const { asset } = yield* uploadAsset({ bytes: pngBytes(1200, 630) }, admin)
      yield* saveSettings(
        {
          legalName: ' VizCad Ltd. ',
          sameAs: ['https://github.com/vizcad', ' https://github.com/vizcad ', ''],
          logoAssetId: asset.id,
          contactRecipient: 'hello@vizcad.test',
          defaultOg: { en: asset.id, tr: '' },
          legalController: { name: 'VizCad Ltd.', address: 'Street 1, City', email: 'privacy@vizcad.test' },
        },
        admin,
      )
      assert.deepStrictEqual(yield* stored, {
        'organization.legalName': 'VizCad Ltd.',
        'organization.sameAs': ['https://github.com/vizcad'],
        'organization.logoAssetId': asset.id,
        'contact.recipient': 'hello@vizcad.test',
        'legal.controller': { name: 'VizCad Ltd.', address: 'Street 1, City', email: 'privacy@vizcad.test' },
        'defaultOg.en': asset.id,
      })
      const calls = yield* Ref.get(yield* CachePurges)
      assert.deepStrictEqual(calls, [{ kind: 'host', hostname: 'vizcad.test' }])
      // The contact form reads the same setting (programs/contact.ts).
      assert.strictEqual(yield* contactRecipient, 'hello@vizcad.test')
      const read = yield* getSettings()
      assert.strictEqual(read.settings.defaultOg.en, asset.id)
      assert.strictEqual(read.settings.defaultOg.tr, null)
      assert.strictEqual(read.images[asset.id], asset.url)
      // The setting keeps the image in use (assets.ts usage check).
      assert.strictEqual(yield* tagOf(deleteAsset({ assetId: asset.id })), 'AssetInUse')
      yield* saveSettings(empty, admin)
      assert.deepStrictEqual(yield* stored, {})
    })))

  it.effect('refuses bad values before writing', () =>
    run(Effect.gen(function* () {
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, sameAs: ['http://x.test'] }, admin)), 'ValidationError')
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, sameAs: Array.from({ length: 11 }, (_, i) => `https://x.test/${i}`) }, admin)), 'TextTooLong')
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, contactRecipient: 'not-an-email' }, admin)), 'ValidationError')
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, contactRecipient: 'a@b.test\r\nBcc: x@y.test' }, admin)), 'ValidationError')
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, legalName: 'x'.repeat(201) }, admin)), 'TextTooLong')
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, logoAssetId: 'missing' }, admin)), 'AssetUnavailable')
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, legalController: { name: 'A', address: '', email: 'a@b.test' } }, admin)), 'ValidationError')
      // The address may span lines, but no other control character (it goes into the privacy texts, 6e).
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, legalController: { name: 'A', address: 'Street 1\u0000City', email: 'a@b.test' } }, admin)), 'ValidationError')
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, legalController: { name: 'A', address: 'Street 1\tCity', email: 'a@b.test' } }, admin)), 'ValidationError')
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, legalController: { name: 'A', address: 'x'.repeat(SETTINGS_LIMITS.controllerAddress + 1), email: 'a@b.test' } }, admin)), 'TextTooLong')
      assert.deepStrictEqual(yield* stored, {})
    })))

  it.effect('a multi-line address keeps its lines; CRLF is stored as LF', () =>
    run(Effect.gen(function* () {
      yield* saveSettings({ ...empty, legalController: { name: 'VizCad Ltd.', address: ' Street 1\r\nCity\rCountry ', email: 'privacy@vizcad.test' } }, admin)
      assert.deepStrictEqual((yield* getSettings()).settings.legalController, { name: 'VizCad Ltd.', address: 'Street 1\nCity\nCountry', email: 'privacy@vizcad.test' })
    })))

  it.effect('without purge config nothing is written', () =>
    run(Effect.gen(function* () {
      assert.strictEqual(yield* tagOf(saveSettings({ ...empty, legalName: 'X' }, admin)), 'CacheError')
      assert.deepStrictEqual(yield* stored, {})
    }), { configured: false }))

  it('decodes malformed stored values as unset', () => {
    const settings = decodeSettings([
      { key: 'organization.sameAs', value: 'https://not-an-array.test' },
      { key: 'organization.legalName', value: 42 },
      { key: 'legal.controller', value: { name: 'A' } },
      { key: 'defaultOg.fr', value: 'asset-1' },
    ])
    assert.deepStrictEqual(settings.sameAs, [])
    assert.strictEqual(settings.legalName, null)
    assert.strictEqual(settings.legalController, null)
    assert.strictEqual(settings.defaultOg.fr, 'asset-1')
  })
})
