import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { TestClock } from 'effect/testing'
import type { SQLInputValue } from 'node:sqlite'
import * as DbMemory from '../services/Db.memory'
import { Storage } from '../services/Storage'
import type { MemoryD1 } from '../testing/memoryD1'
import {
  caller, programLayer, seedFileGrant, seedLink, seedMember, seedStoredFile, seedUser, seedWorkspace, T0,
} from '../testing/fixtures'
import { deliverLinkContent, resolveShareLink } from '../programs/shareLinks'
import { listSharedByMe, listSharedWithMe } from '../programs/sharedFiles'
import { drainStorageDeletions, enqueueDeletion } from '../programs/storageCleanup'
import { purgeExpiredTrash, purgeFile, trashFile } from '../programs/trash'
import { putThumbnail } from '../programs/delivery'
import { runBatch } from '../programs/shared'
import { png } from '../testing/images'

/**
 * Review 2026-12-07 S-F1: hot statements must never read these tables in full. Each test runs real program flows on the
 * in-memory database, records every statement they issue, and EXPLAINs it: a `SCAN` of one of these tables (directly or
 * by its alias) fails, so a query added without an index fails here, not in production.
 */
const BIG_TABLES = new Set(['files', 'file_versions', 'member', 'file_access', 'share_links'])
const NOT_ALIAS = new Set(['where', 'on', 'inner', 'left', 'join', 'using', 'order', 'group', 'limit', 'union', 'set', 'values', 'select', 'cross', 'natural', 'outer'])

/** Alias (or bare name) to table, from every `FROM`/`JOIN`/`UPDATE`/`INTO` clause of the statement. */
const tablesOf = (sql: string) => {
  const names = new Map<string, string>()
  for (const m of sql.matchAll(/\b(?:from|join|update|into)\s+["`]?(\w+)["`]?(?:\s+(?:as\s+)?["`]?(\w+)["`]?)?/gi)) {
    const table = (m[1] ?? '').toLowerCase()
    names.set(table, table)
    const alias = m[2]?.toLowerCase()
    if (alias !== undefined && !NOT_ALIAS.has(alias)) names.set(alias, table)
  }
  return names
}

interface Seen { readonly sql: string; readonly params: ReadonlyArray<SQLInputValue> }

/** Statements whose plan reads a big table in full, with the plan line. */
const fullScans = (d1: MemoryD1, seen: ReadonlyArray<Seen>) => {
  const found: Array<string> = []
  for (const { sql, params } of seen) {
    if (!/^\s*(select|insert|update|delete|with)\b/i.test(sql)) continue
    const names = tablesOf(sql)
    const plan = d1.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>
    for (const { detail } of plan) {
      const scanned = /^SCAN (\w+)/.exec(detail)?.[1]?.toLowerCase()
      const table = scanned === undefined ? undefined : names.get(scanned) ?? scanned
      if (table !== undefined && BIG_TABLES.has(table)) found.push(`${detail} (${table})\n  in: ${sql.replace(/\s+/g, ' ').slice(0, 300)}`)
    }
  }
  return [...new Set(found)]
}

/** Runs `flow` on a recording database and returns the full scans its statements plan. */
const scansOf = <A, E, R>(flow: Effect.Effect<A, E, R>) => {
  const seen: Array<Seen> = []
  let d1: MemoryD1 | undefined
  let recording = false
  const layer = programLayer(undefined, {}, DbMemory.observed((sql, params) => { if (recording) seen.push({ sql, params: [...params] }) }, (opened) => { d1 = opened }))
  return TestClock.setTime(T0 * 1000).pipe(
    Effect.andThen(world),
    Effect.andThen(Effect.sync(() => { recording = true })),
    Effect.andThen(flow),
    Effect.andThen(Effect.sync(() => (d1 === undefined ? ['no database'] : fullScans(d1, seen)))),
    Effect.provide(layer),
  )
}

const world = Effect.gen(function* () {
  yield* seedUser('bob')
  yield* seedUser('gail')
  yield* seedWorkspace('acme', 'bob')
  yield* seedMember('acme', 'gail', 'guest')
  yield* seedStoredFile('f1', 'bob', 'acme', 'solid cube')
  yield* seedStoredFile('f2', 'bob', 'acme', 'other cube')
  yield* seedFileGrant('f1', 'gail', 'acme', 'view')
})

const visitor = { requestId: 'ray', ip: '198.51.100.5', userAgent: 'test', cookie: null }

describe('query plans of hot statements (no full scan of big tables)', () => {
  it.effect('the storage drain: the reference check for every queued key', () =>
    Effect.gen(function* () {
      const scans = yield* scansOf(Effect.gen(function* () {
        yield* (yield* Storage).put('w/acme/f/f1/gone', 'x')
        yield* runBatch((d) => [enqueueDeletion(d, 'w/acme/f/f1/gone', 'purged', T0), enqueueDeletion(d, 'w/acme/f/f1/obj-f1', 'purged', T0)])
        yield* drainStorageDeletions()
      }))
      assert.deepStrictEqual(scans, [])
    }))

  it.effect('trash, then purge one file (guard, key queue with its NOT EXISTS checks, RESTRICT deletes)', () =>
    Effect.gen(function* () {
      const scans = yield* scansOf(Effect.gen(function* () {
        yield* trashFile(caller('bob'), { workspaceId: 'acme', fileId: 'f2' })
        yield* purgeFile(caller('bob'), { workspaceId: 'acme', fileId: 'f2' })
      }))
      assert.deepStrictEqual(scans, [])
    }))

  it.effect('the daily trash purge (candidates and each purge)', () =>
    Effect.gen(function* () {
      const scans = yield* scansOf(Effect.gen(function* () {
        yield* trashFile(caller('bob'), { workspaceId: 'acme', fileId: 'f2' })
        yield* TestClock.adjust('40 days')
        yield* purgeExpiredTrash()
      }))
      assert.deepStrictEqual(scans, [])
    }))

  it.effect('a share link: open and deliver (lookup by token digest)', () =>
    Effect.gen(function* () {
      const scans = yield* scansOf(Effect.gen(function* () {
        const token = yield* seedLink('11111111-1111-4111-8111-111111111111', 'f1', 'acme')
        yield* resolveShareLink(visitor, token)
        yield* deliverLinkContent(visitor, token, null)
      }))
      assert.deepStrictEqual(scans, [])
    }))

  it.effect('a thumbnail upload (guard, replaced key queued)', () =>
    Effect.gen(function* () {
      const scans = yield* scansOf(putThumbnail(caller('bob'), { fileId: 'f1', version: 'current', expectedVersion: 1, contentType: 'image/png', bytes: png() }))
      assert.deepStrictEqual(scans, [])
    }))

  it.effect('the shared-with-me and shared-by-me lists', () =>
    Effect.gen(function* () {
      const scans = yield* scansOf(Effect.gen(function* () {
        yield* listSharedWithMe(caller('gail'), { workspaceId: 'acme', limit: 20, cursor: null })
        yield* listSharedByMe(caller('bob'), { workspaceId: 'acme', limit: 20, cursor: null })
      }))
      assert.deepStrictEqual(scans, [])
    }))

  it('tablesOf resolves aliases, so a scan written as `SCAN o` is still caught', () => {
    const names = tablesOf('SELECT 1 FROM files o WHERE o.id <> ? AND EXISTS (SELECT 1 FROM file_versions AS ov JOIN member m ON m.id = ov.id)')
    assert.strictEqual(names.get('o'), 'files')
    assert.strictEqual(names.get('ov'), 'file_versions')
    assert.strictEqual(names.get('m'), 'member')
  })
})
