import { assert, describe, it } from '@effect/vitest'
import { describe as plainDescribe, expect, it as plainIt } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { TestClock } from 'effect/testing'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as schema from '../db/schema'
import { DbError } from '../errors'
import { Db } from '../services/Db'
import { defaultPlan } from '../services/Entitlements'
import { MemoryStorageControl, Storage } from '../services/Storage'
import { programLayer, rows, seedFile, seedUser, seedWorkspace, T0 } from '../testing/fixtures'
import { DAILY, runCron, runJobs } from './cron'
import { drainStorageDeletions, enqueueDeletion } from './storageCleanup'
import { runBatch } from './shared'
import { purgeExpiredTrash } from './trash'

/** Review 2026-12-07 S-F3 / V-F2: one poisoned row or one failing job never stops the rest, and a failure is visible. */
const DAY = 24 * 60 * 60
const run = <A, E, R>(body: Effect.Effect<A, E, R>) => TestClock.setTime(T0 * 1000).pipe(Effect.andThen(body), Effect.provide(programLayer(defaultPlan)))
const exec = (statement: ReturnType<typeof sql>) => Db.use((db) => db.use((d) => d.run(statement)))

/** Three files in the trash for 40 days; `old0` is the oldest, so it comes first every day. */
const expiredTrash = Effect.gen(function* () {
  yield* seedUser('bob')
  yield* seedWorkspace('acme', 'bob')
  for (const [i, id] of ['old0', 'old1', 'old2'].entries()) {
    yield* seedFile(id, 'bob', 'acme')
    yield* Db.use((db) => db.use((d) => d.update(schema.files).set({ isDeleted: true, deletedAt: new Date((T0 - (40 - i) * DAY) * 1000) }).where(eq(schema.files.id, id))))
  }
  // A production-only legacy table with a RESTRICT key on the oldest file: its delete fails on every run.
  yield* exec(sql`CREATE TABLE legacy_pins (fileId TEXT NOT NULL REFERENCES files(id) ON DELETE RESTRICT)`)
  yield* exec(sql`INSERT INTO legacy_pins (fileId) VALUES ('old0')`)
})

describe('cron isolation', () => {
  it.effect('the trash purge skips a file that cannot be deleted and still purges the ones after it', () =>
    run(Effect.gen(function* () {
      yield* expiredTrash
      assert.deepStrictEqual(yield* purgeExpiredTrash(), { purged: 2, failed: 1 })
      assert.deepStrictEqual((yield* rows('files')).map((f) => f.id), ['old0'])
      // The next day the poisoned file is first again: the others still go.
      assert.deepStrictEqual(yield* purgeExpiredTrash(), { purged: 0, failed: 1 })
    })))

  it.effect('the daily run with a poisoned file still runs every later job, then fails naming the purge', () =>
    run(Effect.gen(function* () {
      yield* expiredTrash
      const failure = yield* Effect.flip(runCron(DAILY))
      assert.deepStrictEqual([failure._tag, 'jobs' in failure ? failure.jobs : []], ['CronJobsFailed', ['purgeExpiredTrash']])
      assert.deepStrictEqual((yield* rows('files')).map((f) => f.id), ['old0'])
    })))

  it.effect('a job that dies (a defect) or fails is logged, the next job still runs, and the run fails at the end', () =>
    run(Effect.gen(function* () {
      const ran: Array<string> = []
      const mark = (name: string) => Effect.sync(() => void ran.push(name))
      const failure = yield* Effect.flip(runJobs([
        ['dies', mark('dies').pipe(Effect.andThen(Effect.die('BigInt cannot be serialized')))],
        ['fails', mark('fails').pipe(Effect.andThen(Effect.fail(new DbError({ cause: 'down' }))))],
        ['unserializable summary', mark('unserializable summary').pipe(Effect.as({ n: 1n }))],
        ['works', mark('works')],
      ]))
      assert.deepStrictEqual(ran, ['dies', 'fails', 'unserializable summary', 'works'])
      assert.strictEqual(failure._tag, 'CronJobsFailed')
      assert.deepStrictEqual(failure.jobs, ['dies', 'fails', 'unserializable summary'])
    })))

  it.effect('all jobs fine: the run succeeds', () =>
    run(runJobs([['a', Effect.void], ['b', Effect.succeed({ deleted: 3 })]])))

  it.effect('the storage drain goes on past a key whose delete dies', () =>
    run(Effect.gen(function* () {
      const real = yield* Storage
      yield* real.put('w/acme/f/f1/a', 'a')
      yield* real.put('w/acme/f/f1/b', 'b')
      yield* runBatch((d) => ['w/acme/f/f1/a', 'w/acme/f/f1/b'].map((key) => enqueueDeletion(d, key, 'purged', T0)))
      const dying = Storage.of({ ...real, delete: (keys) => (keys.includes('w/acme/f/f1/a') ? Effect.die('binding crashed') : real.delete(keys)) })
      const summary = yield* drainStorageDeletions().pipe(Effect.provideService(Storage, dying))
      assert.deepStrictEqual(summary, { deleted: 1, skipped: 0, failed: 1 })
      assert.deepStrictEqual(yield* (yield* MemoryStorageControl).keys, ['w/acme/f/f1/a'])
    })))
})

/**
 * Every job loop over rows runs each item through `isolated` (programs/shared.ts). A loop over pages or rounds is fine;
 * a loop over items without it fails here.
 */
const here = fileURLToPath(new URL('.', import.meta.url))
const EXEMPT_LOOPS: Readonly<Record<string, string>> = {
  // One call per batch of targets; a failed call is a typed CacheError the loop records and retries (attempt()).
  drainCachePurges: 'batched API calls, failures recorded per batch',
}

plainDescribe('cron job loops', () => {
  plainIt('isolate each item', () => {
    const cron = readFileSync(join(here, 'cron.ts'), 'utf8')
    const jobs = [...cron.matchAll(/\['\w+', (\w+)\(/g)].map((m) => m[1] ?? '')
    expect(jobs.length).toBeGreaterThan(8)
    const sources = readdirSync(here).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => readFileSync(join(here, f), 'utf8'))
    const unguarded: Array<string> = []
    for (const name of jobs) {
      const source = sources.find((s) => s.includes(`export const ${name} = Effect.fn('${name}')`))
      expect(source, name).toBeDefined()
      if (EXEMPT_LOOPS[name] !== undefined) continue
      const start = source?.indexOf(`export const ${name} = `) ?? 0
      const body = source?.slice(start, source.indexOf('\n})\n', start)) ?? ''
      const lines = body.split('\n')
      lines.forEach((line, at) => {
        if (/\bfor \(const /.test(line) && !lines.slice(at, at + 8).some((l) => /\bisolated\(/.test(l))) unguarded.push(`${name}: ${line.trim()}`)
      })
    }
    expect(unguarded).toEqual([])
  })
})
