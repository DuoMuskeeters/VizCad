import { Effect } from 'effect'
import { CronJobsFailed } from '../errors'
import { AppConfig } from '../services/AppConfig'
import type { Cache } from '../services/Cache'
import type { Db } from '../services/Db'
import type { Email } from '../services/Email'
import type { Entitlements } from '../services/Entitlements'
import type { Storage } from '../services/Storage'
import { pruneAccessLog } from './accessLogCleanup'
import { drainStorageDeletions, expireUploadSessions, pruneSecurityLog } from './storageCleanup'
import { purgeExpiredTrash } from './trash'
import { expireDerivativeSessions } from './derivatives'
import { DRAIN_MAX_CALLS, drainCachePurges } from './cachePurges'
import { pruneContactMessages, retryContactEmails } from './contact'
import { pruneExpiredSessions } from './sessionCleanup'
import { causeTag } from './shared'

/** Must match `triggers.crons` in wrangler.jsonc (top level; `env.production` overrides it with an empty list before the cutover). */
export const HOURLY = '0 * * * *'
export const DAILY = '30 3 * * *'
/** Edge cache purge queue (docs/12 §7.4 step 4). Its own invocation: nothing else shares its CPU and subrequest budget. */
export const PURGE = '*/10 * * * *'

/** Items a loop logged and skipped (`isolated`): a summary with `failed > 0`. */
const itemsFailed = (summary: unknown) =>
  typeof summary === 'object' && summary !== null && 'failed' in summary && typeof summary.failed === 'number' && summary.failed > 0

/**
 * Runs one job; any failure, a typed error or a defect, is logged with the job's name and the error tag only and never
 * stops the next job (review 2026-12-07 S-F3). A job whose summary reports failed items counts as failed too, so a loop
 * where every item fails never looks fine. Returns whether the job succeeded.
 */
const job = <A, E, R>(name: string, run: Effect.Effect<A, E, R>) =>
  run.pipe(
    Effect.flatMap((summary) => {
      const fields = { job: name, summary: JSON.stringify(summary) }
      return itemsFailed(summary)
        ? Effect.logError('cron job had failed items').pipe(Effect.annotateLogs(fields), Effect.as(false))
        : Effect.logInfo('cron job done').pipe(Effect.annotateLogs(fields), Effect.as(true))
    }),
    Effect.catchCause((cause) => Effect.logError('cron job failed').pipe(Effect.annotateLogs({ job: name, error: causeTag(cause) }), Effect.as(false))),
  )

/** What the cron jobs may use (entry.cron.ts provides exactly these). */
export type CronServices = Db | Storage | AppConfig | Email | Entitlements | Cache

export type Jobs = ReadonlyArray<readonly [name: string, run: Effect.Effect<unknown, unknown, CronServices>]>

/**
 * Runs every job in order, each isolated. When any failed, the run fails with `CronJobsFailed` after the last one, so the
 * `scheduled` invocation is marked failed in the dashboard instead of looking fine (review 2026-12-07 V-F2).
 */
export const runJobs = (jobs: Jobs) =>
  Effect.gen(function* () {
    const failed: Array<string> = []
    for (const [name, run] of jobs) if (!(yield* job(name, run))) failed.push(name)
    if (failed.length > 0) return yield* new CronJobsFailed({ jobs: failed })
  })

/**
 * The scheduled work for one cron expression (docs/09 §9.2). Hourly: expire abandoned upload and derivative sessions, then drain the R2
 * deletion queue. Daily: purge trash past its retention (D21: 30 days; this runs as the system and queues
 * the R2 keys for the next hourly drain), then prune the access log (per workspace `Entitlements.auditRetentionDays`, 365 by default) and the security log (D21, 90 days).
 * Contact form (docs/12 §3.1): hourly, retry unsent messages (5 per run, 5 attempts each); daily, delete messages older than 365 days.
 * Daily: delete auth sessions that expired more than 30 days ago (privacy policy, docs/12 §8).
 * Every 10 minutes: drain the edge cache purge queue, at most 3 API calls / 300 URLs (docs/12 §7.4).
 */
export const runCron = (cron: string) =>
  Effect.gen(function* () {
    if (cron === HOURLY) {
      return yield* runJobs([
        ['expireUploadSessions', expireUploadSessions()],
        ['expireDerivativeSessions', expireDerivativeSessions()],
        ['drainStorageDeletions', drainStorageDeletions()],
        ['retryContactEmails', retryContactEmails()],
      ])
    }
    if (cron === DAILY) {
      const { securityLogRetentionDays } = yield* AppConfig
      return yield* runJobs([
        ['purgeExpiredTrash', purgeExpiredTrash()],
        ['pruneAccessLog', pruneAccessLog()],
        ['pruneSecurityLog', pruneSecurityLog(securityLogRetentionDays)],
        ['pruneContactMessages', pruneContactMessages()],
        ['pruneExpiredSessions', pruneExpiredSessions()],
      ])
    }
    if (cron === PURGE) return yield* runJobs([['drainCachePurges', drainCachePurges({ maxCalls: DRAIN_MAX_CALLS })]])
    yield* Effect.logWarning('unknown cron expression').pipe(Effect.annotateLogs({ cron }))
  })
