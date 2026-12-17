import { inArray, lt } from 'drizzle-orm'
import { Effect } from 'effect'
import * as schema from '../db/schema'
import { Db } from '../services/Db'
import { fromUnixSeconds } from '../time'
import { nowSeconds } from './shared'

/** Days a session row is kept after it expires (docs/12 §8, privacy policy "Sessions"). Sign-out deletes the row at once (better-auth). */
export const SESSION_RETENTION_DAYS = 30
const DAY = 24 * 60 * 60
/** Rows per `DELETE`. The statement binds two values (cutoff and limit), far below D1's 100 bound parameters. */
const PRUNE_BATCH = 500
/** At most 20 rounds (10 000 rows) per run, so one run stays small; the rest follows the next day. */
const MAX_ROUNDS = 20

/**
 * Daily: deletes better-auth `session` rows whose `expiresAt` is more than `SESSION_RETENTION_DAYS` in the past, in
 * groups of `PRUNE_BATCH`. Each round is one self-contained `DELETE … WHERE id IN (SELECT … LIMIT n)`, so no
 * transaction is needed; a crash between rounds only leaves older rows for the next run.
 */
export const pruneExpiredSessions = Effect.fn('pruneExpiredSessions')(function* () {
  const db = yield* Db
  const cutoff = fromUnixSeconds((yield* nowSeconds) - SESSION_RETENTION_DAYS * DAY)
  const session = schema.session
  let total = 0
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const gone = yield* db.use((d) =>
      d.delete(session)
        .where(inArray(session.id, d.select({ id: session.id }).from(session).where(lt(session.expiresAt, cutoff)).limit(PRUNE_BATCH)))
        .returning({ id: session.id }),
    )
    total += gone.length
    if (gone.length < PRUNE_BATCH) break
  }
  return { deleted: total }
})
