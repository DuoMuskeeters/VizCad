import { assert, describe, it } from '@effect/vitest'
import { eq } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { purgeLogStatus } from '#/shared/cmsTypes'
import * as schema from '../../db/schema'
import { CacheError } from '../../errors'
import * as AppConfig from '../../services/AppConfig'
import { memoryWith, type MemoryOptions } from '../../services/Cache'
import { Db } from '../../services/Db'
import * as DbMemory from '../../services/Db.memory'
import { rows, T0 } from '../../testing/fixtures'
import { drainCachePurges, enqueuePurges, LATE_PURGE_SECONDS, MAX_ATTEMPTS } from '../cachePurges'
import { runBatch } from '../shared'
import { clearPurges, listPurges, PURGE_HISTORY_SIZE, purgeUrls, retryPurges } from './cache'

const site = new URL('https://vizcad.test')
const layer = (cache: MemoryOptions = {}) => Layer.mergeAll(DbMemory.memory, memoryWith(cache)).pipe(Layer.provideMerge(AppConfig.memory({ siteUrl: site })))
const within = (cache: MemoryOptions = {}) => <A, E, R>(body: Effect.Effect<A, E, R>) => TestClock.setTime(T0 * 1000).pipe(Effect.andThen(body), Effect.provide(layer(cache)))

const publish = (path: string, subject: string, now = T0) =>
  runBatch((d) => enqueuePurges(d, { targets: { urls: [`https://vizcad.test${path}`], host: false }, hostname: site.hostname, reason: 'publish', now, subject }))
const history = listPurges({ limit: 50 }).pipe(Effect.map((r) => r.history))
const outOfRetries = Db.use((db) => db.use((d) => d.update(schema.cachePurges).set({ attempts: MAX_ATTEMPTS, lastError: 'Authentication error' }).where(eq(schema.cachePurges.kind, 'url'))))

describe('purgeLogStatus', () => {
  it('failed beats pending, pending beats partial; nothing left and nothing dropped is done', () => {
    assert.strictEqual(purgeLogStatus({ pending: 1, failed: 1, dropped: 0 }), 'failed')
    assert.strictEqual(purgeLogStatus({ pending: 2, failed: 0, dropped: 1 }), 'pending')
    assert.strictEqual(purgeLogStatus({ pending: 0, failed: 0, dropped: 1 }), 'partial')
    assert.strictEqual(purgeLogStatus({ pending: 0, failed: 0, dropped: 0 }), 'done')
  })
})

describe('listPurges history', () => {
  it.effect('newest first; a change is pending until its late row is purged too, then done', () =>
    within()(Effect.gen(function* () {
      yield* publish('/blog/a', 'A · en')
      yield* publish('/blog/b', 'B · en')
      yield* drainCachePurges()
      const first = yield* history
      assert.deepStrictEqual(first.map((e) => [e.subject, e.status, e.purged, e.pending, e.failed]), [
        ['B · en', 'pending', 1, 1, 0],
        ['A · en', 'pending', 1, 1, 0],
      ])
      yield* TestClock.adjust(`${LATE_PURGE_SECONDS + 1} seconds`)
      yield* drainCachePurges()
      const after = yield* history
      assert.deepStrictEqual(after.map((e) => [e.subject, e.status, e.purged, e.pending]), [
        ['B · en', 'done', 2, 0],
        ['A · en', 'done', 2, 0],
      ])
      assert.deepStrictEqual(after.map((e) => [e.reason, e.sample, e.targets, e.host, e.createdAt]), [
        ['publish', 'https://vizcad.test/blog/b', 1, false, T0],
        ['publish', 'https://vizcad.test/blog/a', 1, false, T0],
      ])
    })),
  )

  it.effect(`shows the last ${PURGE_HISTORY_SIZE} changes`, () =>
    within()(Effect.gen(function* () {
      for (let i = 0; i < PURGE_HISTORY_SIZE + 5; i++) yield* publish(`/blog/p${i}`, `P${i}`, T0 + i)
      const entries = yield* history
      assert.strictEqual(entries.length, PURGE_HISTORY_SIZE)
      assert.strictEqual(entries[0]?.subject, `P${PURGE_HISTORY_SIZE + 4}`)
    })),
  )

  it.effect('rows out of retries make the change failed with the last error; a retry keeps them under the same change', () =>
    within({ fail: () => new CacheError({ reason: 'Authentication error' }) })(Effect.gen(function* () {
      yield* publish('/blog/a', 'A · en')
      yield* drainCachePurges()
      yield* outOfRetries
      const [failed] = yield* history
      assert.strictEqual(failed?.status, 'failed')
      assert.strictEqual(failed?.lastError, 'Authentication error')
      const ids = (yield* rows('cachePurges')).map((r) => r.id)
      yield* retryPurges({ ids })
      const queued = yield* rows('cachePurges')
      assert.isTrue(queued.length > 0 && queued.every((r) => r.logId === failed?.id && r.reason === 'retry'))
      const entries = yield* history
      assert.strictEqual(entries.length, 1)
      assert.strictEqual(entries[0]?.status, 'pending')
    })),
  )

  it.effect('clearing rows out of retries leaves the change partial (dropped unpurged)', () =>
    within({ fail: () => new CacheError({ reason: 'Authentication error' }) })(Effect.gen(function* () {
      yield* publish('/blog/a', 'A · en')
      yield* drainCachePurges()
      yield* outOfRetries
      const ids = (yield* rows('cachePurges')).map((r) => r.id)
      assert.strictEqual((yield* clearPurges({ ids })).cleared, ids.length)
      const [entry] = yield* history
      assert.deepStrictEqual([entry?.status, entry?.dropped, entry?.pending, entry?.failed], ['partial', ids.length, 0, 0])
    })),
  )

  it.effect('a manual URL purge is an entry of its own', () =>
    within()(Effect.gen(function* () {
      yield* purgeUrls({ urls: ['https://vizcad.test/blog'] })
      const [entry] = yield* history
      assert.deepStrictEqual([entry?.reason, entry?.sample, entry?.purged, entry?.status], ['manual', 'https://vizcad.test/blog', 1, 'pending'])
    })),
  )
})
