import { Clock, Effect, Layer } from 'effect'
import { openMemoryD1, type MemoryD1, type StatementObserver } from '../testing/memoryD1'
import { Db, make } from './Db'

/**
 * Test layer: a fresh in-memory SQLite database with every migration in drizzle/ applied (SQL `unixepoch()` reads the Effect clock, so TestClock moves it), behind
 * the same Drizzle D1 driver as production. Node only (node:sqlite); never import from Worker code.
 */
export const memory = Layer.effect(
  Db,
  Effect.acquireRelease(
    Clock.clockWith((clock) => Effect.sync(() => openMemoryD1({ nowMillis: () => clock.currentTimeMillisUnsafe() }))),
    (d1) => Effect.sync(() => d1.close()),
  ).pipe(Effect.map((d1) => make(d1.binding))),
)

/**
 * `memory`, plus every statement the programs run reported to `observe`, and the database itself to `opened` (the
 * query-plan test EXPLAINs each statement against it).
 */
export const observed = (observe: StatementObserver, opened: (d1: MemoryD1) => void) =>
  Layer.effect(
    Db,
    Effect.acquireRelease(
      Clock.clockWith((clock) => Effect.sync(() => {
        const d1 = openMemoryD1({ nowMillis: () => clock.currentTimeMillisUnsafe(), observe })
        opened(d1)
        return d1
      })),
      (d1) => Effect.sync(() => d1.close()),
    ).pipe(Effect.map((d1) => make(d1.binding))),
  )
