import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { TestClock } from 'effect/testing'
import * as schema from '../db/schema'
import { Db } from '../services/Db'
import { programLayer, rows, seedUser, T0 } from '../testing/fixtures'
import { DAILY, runCron } from './cron'
import { pruneExpiredSessions, SESSION_RETENTION_DAYS } from './sessionCleanup'

const run = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  TestClock.setTime(T0 * 1000).pipe(Effect.andThen(body), Effect.provide(programLayer()))

/** A session for `bob` that expired `expiredDaysAgo` days before T0 (negative: still valid). */
const session = (id: string, expiredDaysAgo: number) => ({
  id,
  token: `token-${id}`,
  userId: 'bob',
  expiresAt: new Date((T0 - expiredDaysAgo * 86400) * 1000),
  createdAt: new Date((T0 - 400 * 86400) * 1000),
  updatedAt: new Date((T0 - 400 * 86400) * 1000),
})

const insert = (values: ReadonlyArray<ReturnType<typeof session>>) =>
  Effect.forEach(
    Array.from({ length: Math.ceil(values.length / 10) }, (_, i) => values.slice(i * 10, i * 10 + 10)),
    (chunk) => Db.use((db) => db.use((d) => d.insert(schema.session).values([...chunk]))),
    { discard: true },
  )

const ids = rows('session').pipe(Effect.map((all) => all.map((r) => r.id).sort()))

describe('pruneExpiredSessions', () => {
  it.effect('deletes sessions expired more than 30 days ago and keeps valid and recently expired ones', () =>
    run(Effect.gen(function* () {
      yield* seedUser('bob')
      assert.strictEqual(SESSION_RETENTION_DAYS, 30)
      yield* insert([session('valid', -7), session('recent', 1), session('edge', 29), session('old', 31), session('older', 400)])
      assert.deepStrictEqual(yield* pruneExpiredSessions(), { deleted: 2 })
      assert.deepStrictEqual(yield* ids, ['edge', 'recent', 'valid'])
      assert.deepStrictEqual(yield* pruneExpiredSessions(), { deleted: 0 })
    })))

  it.effect('deletes in bounded rounds until nothing old is left', () =>
    run(Effect.gen(function* () {
      yield* seedUser('bob')
      yield* insert([...Array.from({ length: 1234 }, (_, i) => session(`bulk-${i}`, 60)), session('valid', -1)])
      assert.deepStrictEqual(yield* pruneExpiredSessions(), { deleted: 1234 })
      assert.deepStrictEqual(yield* ids, ['valid'])
    })))

  it.effect('runs in the daily cron', () =>
    run(Effect.gen(function* () {
      yield* seedUser('bob')
      yield* insert([session('valid', -1), session('old', 45)])
      yield* runCron(DAILY)
      assert.deepStrictEqual(yield* ids, ['valid'])
    })))
})
