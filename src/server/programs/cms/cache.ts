import { and, asc, count, desc, gte, inArray, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { type PurgeLogEntry, purgeLogStatus } from '#/shared/cmsTypes'
import { isMarketingPath } from '#/shared/marketingRoutes'
import * as schema from '../../db/schema'
import { CacheError, ValidationError } from '../../errors'
import { AppConfig } from '../../services/AppConfig'
import { Cache, CacheErrorReason, siteUrlOf } from '../../services/Cache'
import { type Database, Db } from '../../services/Db'
import { toUnixSeconds } from '../../time'
import { countIntoLog, DRAIN_MAX_CALLS, drainCachePurges, enqueuePurges, MAX_ATTEMPTS, PUBLISH_MAX_CALLS } from '../cachePurges'
import { runBatch } from '../batch'
import { nowSeconds } from '../ids'

/**
 * Admin cache operations behind `/api/cms` (docs/12 §3.2, §9 "Önbellek"): the purge queue, its drain, and manual
 * purges of site URLs or the site hostname. Every write goes through the queue (`cache_purges`) like a publish, so a
 * failed purge stays visible and the cron finishes it. Callers are platform admins (http/cms.ts checks that first).
 */

export interface PurgeRow {
  readonly id: number
  readonly kind: 'url' | 'host'
  readonly target: string
  readonly reason: string
  readonly attempts: number
  readonly lastError: string | null
  /** Unix seconds. */
  readonly notBefore: number
  readonly createdAt: number
  /** Out of automatic retries (`MAX_ATTEMPTS`); only a manual purge moves the target again. */
  readonly failed: boolean
}

/** The cache screen's history: the newest changes that queued purges. */
export const PURGE_HISTORY_SIZE = 50

const l = schema.cachePurgeLog
/**
 * Queue rows of a log entry still waiting (`failed`: out of retries), counted when the history is read. The outer id
 * is spelled out: Drizzle writes a single-table select's columns unqualified, and a bare `"id"` would mean `q.id`.
 */
const queuedOf = (failed: boolean) =>
  sql<number>`(SELECT count(*) FROM "cache_purges" q WHERE q."logId" = "cache_purge_log"."id" AND q."attempts" ${sql.raw(failed ? '>=' : '<')} ${MAX_ATTEMPTS})`

/**
 * The queue, oldest due first, whether purging is configured at all (the screen's red banner, K5), and the history of
 * the last `PURGE_HISTORY_SIZE` changes with what became of their purges.
 */
export const listPurges = Effect.fn('listPurges')(function* (input: { readonly limit: number }) {
  const db = yield* Db
  const cache = yield* Cache
  const [rows, [total], [failed], log] = yield* db.use((d) =>
    d.batch([
      d.select().from(schema.cachePurges).orderBy(asc(schema.cachePurges.notBefore), asc(schema.cachePurges.id)).limit(input.limit),
      d.select({ n: count() }).from(schema.cachePurges),
      d.select({ n: count() }).from(schema.cachePurges).where(gte(schema.cachePurges.attempts, MAX_ATTEMPTS)),
      d.select({ entry: l, pending: queuedOf(false).as('pending'), failed: queuedOf(true).as('failedRows') }).from(l).orderBy(desc(l.id)).limit(PURGE_HISTORY_SIZE),
    ]),
  )
  return {
    configured: cache.configured,
    total: total?.n ?? 0,
    failed: failed?.n ?? 0,
    history: log.map(({ entry, pending, failed: failedRows }): PurgeLogEntry => {
      const counts = { pending: Number(pending), failed: Number(failedRows), purged: entry.purged, dropped: entry.dropped }
      return {
        id: entry.id,
        reason: entry.reason,
        subject: entry.subject,
        sample: entry.sample,
        targets: entry.targets,
        host: entry.host,
        createdAt: toUnixSeconds(entry.createdAt),
        ...counts,
        lastError: entry.lastError,
        status: purgeLogStatus(counts),
      }
    }),
    rows: rows.map((r): PurgeRow => ({
      id: r.id,
      kind: r.kind,
      target: r.target,
      reason: r.reason,
      attempts: r.attempts,
      lastError: r.lastError,
      notBefore: toUnixSeconds(r.notBefore),
      createdAt: toUnixSeconds(r.createdAt),
      failed: r.attempts >= MAX_ATTEMPTS,
    })),
  }
})

/** A purge without config would only pretend (docs/12 rule 2): refused before anything is queued. */
export const requireConfigured = Effect.gen(function* () {
  const cache = yield* Cache
  if (!cache.configured) return yield* new CacheError({ reason: CacheErrorReason.notConfigured })
})

/** Runs the queue now, as many API calls as a request of this kind may make. */
export const drainPurges = Effect.fn('drainPurges')(function* () {
  yield* requireConfigured
  return { purge: yield* drainCachePurges({ maxCalls: DRAIN_MAX_CALLS }) }
})

/**
 * Queues the given site URLs (absolute, on the site origin, no query, inside the edge-cached marketing space) twice,
 * now and 60 s later, and drains right away with the publish budget. A URL off the site or outside the cached space
 * is a bad request: purging it could never change anything.
 */
export const purgeUrls = Effect.fn('purgeUrls')(function* (input: { readonly urls: ReadonlyArray<string> }) {
  yield* requireConfigured
  const { siteUrl } = yield* AppConfig
  const urls = new Set<string>()
  for (const raw of input.urls) {
    const url = siteUrlOf(siteUrl, raw)
    if (url === undefined || !isMarketingPath(url.pathname)) return yield* new ValidationError({ message: 'urls must be cached pages of the site' })
    // Origin and path only: no credentials or fragment from the given URL are stored.
    urls.add(`${url.origin}${url.pathname}`)
  }
  const now = yield* nowSeconds
  yield* runBatch((d) => enqueuePurges(d, { targets: { urls: [...urls], host: false }, hostname: siteUrl.hostname, reason: 'manual', now }))
  return { urls: urls.size, purge: yield* drainCachePurges({ maxCalls: PUBLISH_MAX_CALLS }) }
})

/** Hostname purge of the site host only (never `purge_everything`, never another host): one API call. */
export const purgeSiteHost = Effect.fn('purgeSiteHost')(function* () {
  yield* requireConfigured
  const { siteUrl } = yield* AppConfig
  const now = yield* nowSeconds
  yield* runBatch((d) => enqueuePurges(d, { targets: { urls: [], host: true }, hostname: siteUrl.hostname, reason: 'manual', now }))
  return { hostname: siteUrl.hostname, purge: yield* drainCachePurges({ maxCalls: 1 }) }
})

/** D1 binds at most 100 parameters per statement: ids go in chunks well under it (one more for `attempts`). */
export const IDS_PER_QUERY = 90
export const chunks = <A>(all: ReadonlyArray<A>): Array<Array<A>> => {
  const out: Array<Array<A>> = []
  for (let i = 0; i < all.length; i += IDS_PER_QUERY) out.push(all.slice(i, i + IDS_PER_QUERY))
  return out
}

/** Rows out of automatic retries (`attempts >= MAX_ATTEMPTS`) among the given ids; others are left alone. */
const failedRows = Effect.fnUntraced(function* (ids: ReadonlyArray<number>) {
  const db = yield* Db
  const found = yield* Effect.forEach(chunks(ids), (part) =>
    db.use((d) => d.select().from(schema.cachePurges).where(and(inArray(schema.cachePurges.id, part), gte(schema.cachePurges.attempts, MAX_ATTEMPTS)))),
  )
  return found.flat()
})

/** The deletes of the given rows, one statement per chunk (for the same batch as what replaces them). */
const deleteRows = (d: Database, ids: ReadonlyArray<number>) => chunks(ids).map((part) => d.delete(schema.cachePurges).where(inArray(schema.cachePurges.id, part)))

/**
 * `retryPurges(ids)`: failed rows (out of retries) go back to the queue as fresh targets, now and 60 s later like any
 * purge, and the queue drains with the publish budget. Rows still retrying on their own are not touched.
 */
export const retryPurges = Effect.fn('retryPurges')(function* (input: { readonly ids: ReadonlyArray<number> }) {
  yield* requireConfigured
  const rows = yield* failedRows(input.ids)
  if (rows.length === 0) return { retried: 0, purge: null }
  const { siteUrl } = yield* AppConfig
  const now = yield* nowSeconds
  // Rows go back under the change that queued them, so its history entry follows the retry.
  const byLog = new Map<number | null, Array<(typeof rows)[number]>>()
  for (const row of rows) byLog.set(row.logId, [...(byLog.get(row.logId) ?? []), row])
  yield* runBatch((d) => [
    ...deleteRows(d, rows.map((r) => r.id)),
    ...[...byLog].flatMap(([logId, group]) =>
      enqueuePurges(d, {
        targets: { urls: group.filter((r) => r.kind === 'url').map((r) => r.target), host: group.some((r) => r.kind === 'host') },
        hostname: siteUrl.hostname,
        reason: 'retry',
        now,
        logId,
      }),
    ),
  ])
  return { retried: rows.length, purge: yield* drainCachePurges({ maxCalls: PUBLISH_MAX_CALLS }) }
})

/** `clearPurges(ids)`: drops failed rows (out of retries) the admin gave up on. Rows still retrying stay. */
export const clearPurges = Effect.fn('clearPurges')(function* (input: { readonly ids: ReadonlyArray<number> }) {
  const rows = yield* failedRows(input.ids)
  if (rows.length > 0) yield* runBatch((d) => [...deleteRows(d, rows.map((r) => r.id)), ...countIntoLog(d, 'dropped', rows)])
  return { cleared: rows.length }
})
