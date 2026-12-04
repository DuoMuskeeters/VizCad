/** Race helpers for program tests: another request landing at an exact point of a call. Tests only. */
import { Effect, Predicate } from 'effect'
import { type Database, Db } from '../services/Db'

type Statements = Parameters<Database['batch']>[0]

/** A Db whose first `batch` that `matches` first runs `interfere` to the end (against the real Db). */
const beforeBatch = <E, R>(interfere: Effect.Effect<unknown, E, R>, matches: (statements: Statements) => boolean) =>
  Effect.gen(function* () {
    const real = yield* Db
    const context = yield* Effect.context<R | Db>()
    let fired = false
    const hook = (d: Database): Database =>
      new Proxy(d, {
        get: (target, prop, receiver) => {
          if (prop !== 'batch' || fired) return Reflect.get(target, prop, receiver)
          const batch: Database['batch'] = async (statements) => {
            if (!fired && matches(statements)) {
              fired = true
              await Effect.runPromise(interfere.pipe(Effect.provide(context)))
            }
            return target.batch(statements)
          }
          return batch
        },
      })
    return Db.of({ use: (query) => real.use((d) => query(hook(d))) })
  })

/**
 * A Db whose first `batch` first runs `interfere` to the end (against the real Db): the other request lands exactly
 * between the call's reads and its write.
 */
export const beforeFirstBatch = <E, R>(interfere: Effect.Effect<unknown, E, R>) => beforeBatch(interfere, () => true)

const writesGuard = (statement: unknown) =>
  Predicate.hasProperty(statement, 'toSQL') && Predicate.isFunction(statement.toSQL) && JSON.stringify(statement.toSQL()).includes('batch_guard')

/**
 * Like `beforeFirstBatch`, but waits for the first batch holding a `guard` statement (programs/shared.ts): calls that
 * read with batches of selects first are interfered with just before their guarded write.
 */
export const beforeGuardedBatch = <E, R>(interfere: Effect.Effect<unknown, E, R>) => beforeBatch(interfere, (statements) => statements.some(writesGuard))
