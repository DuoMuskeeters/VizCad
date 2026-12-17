import { type SQL, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { Cause, Effect, Option, Predicate } from 'effect'
import * as schema from '../db/schema'
import { DbError, WriteConflict } from '../errors'
import { type Database, Db } from '../services/Db'

/** Every message in an error's cause chain (Drizzle wraps the D1/SQLite error). */
const messages = (error: unknown) => {
  const out: Array<string> = []
  let current: unknown = error
  for (let depth = 0; depth < 6 && Predicate.isObject(current); depth++) {
    if (Predicate.hasProperty(current, 'message') && Predicate.isString(current.message)) out.push(current.message)
    current = Predicate.hasProperty(current, 'cause') ? current.cause : undefined
  }
  return out.join('\n')
}

/** True when a DbError came from the named constraint (`UNIQUE constraint failed: organization.slug`, a CHECK name, ...). */
const violates = (error: DbError, constraint: string) => messages(error.cause).includes(constraint)

type Statements = (d: Database) => ReadonlyArray<BatchItem<'sqlite'>>

/**
 * One atomic D1 batch. A failed `guard` (batch_guard CHECK) becomes WriteConflict: nothing was written. Other
 * constraint failures can be mapped with `onConstraint` (constraint text -> error); the rest stay DbError.
 */
export const runBatch = Effect.fnUntraced(function* <E = never>(
  statements: Statements,
  onConstraint: ReadonlyArray<readonly [string, () => E]> = [],
) {
  const db = yield* Db
  return yield* db
    .use(async (d): Promise<void> => {
      const [first, ...rest] = statements(d)
      if (first !== undefined) await d.batch([first, ...rest])
    })
    .pipe(
      Effect.catchTag('DbError', (error): Effect.Effect<never, DbError | WriteConflict | E> => {
        if (violates(error, 'batch_guard_failed')) return Effect.fail(new WriteConflict())
        const mapped = onConstraint.find(([constraint]) => violates(error, constraint))
        return mapped ? Effect.fail(mapped[1]()) : Effect.fail(error)
      }),
    )
})

/** A batch statement that aborts the batch unless `condition` holds at write time. */
export const guard = (d: Database, condition: SQL) =>
  d.insert(schema.batchGuard).values({ ok: sql`CASE WHEN ${condition} THEN 1 ELSE 0 END` })

/** The tag of a failure for logs: the typed error's `_tag`, or `Defect` for a thrown or unexpected one. Never its payload. */
export const causeTag = (cause: Cause.Cause<unknown>) =>
  Option.match(Cause.findErrorOption(cause), {
    onNone: () => 'Defect',
    onSome: (error) => (Predicate.hasProperty(error, '_tag') && Predicate.isString(error._tag) ? error._tag : 'Unknown'),
  })

/**
 * One item of a background loop: any failure of this item, a typed error or a defect, is logged with `label`, the item's
 * id and the error tag, and the result is `undefined`, so one poisoned row never stops the rest of the loop or the
 * jobs after it (review 2026-12-07 S-F3). Cron loops run each item through here (cronIsolation.test.ts).
 */
export const isolated = <A, E, R>(label: string, id: string, effect: Effect.Effect<A, E, R>): Effect.Effect<A | undefined, never, R> =>
  effect.pipe(
    Effect.catchCause((cause) =>
      Effect.logError('background item failed').pipe(Effect.annotateLogs({ label, id, error: causeTag(cause) }), Effect.as(undefined))),
  )
