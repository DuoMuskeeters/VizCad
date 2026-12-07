import { assert, describe, it } from '@effect/vitest'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { TestClock } from 'effect/testing'
import * as schema from '../db/schema'
import { Db } from '../services/Db'
import { caller, programLayer, seedFile, seedMember, seedProject, seedUser, seedWorkspace, T0 } from '../testing/fixtures'
import { listSharedByMe, listSharedWithMe } from './sharedFiles'

/**
 * Review 2026-12-07 S-F8, a property test: for any pattern of rows the permission check drops and any page size, walking
 * the pages from the first cursor to the last gives exactly the one-page list, in order, with no repeats. Seeded, so a
 * failure replays.
 */
const mulberry32 = (seed: number) => () => {
  let t = (seed += 0x6d2b79f5)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const at = (seconds: number) => new Date(seconds * 1000)
type Lister = typeof listSharedWithMe | typeof listSharedByMe

/** Every page from the start: ids in order, how many calls it took. */
const walk = (list: Lister, as: string, limit: number) =>
  Effect.gen(function* () {
    const ids: Array<string> = []
    let cursor: string | null = null
    for (let calls = 1; calls <= 200; calls++) {
      const page: { readonly items: ReadonlyArray<{ readonly id: string }>; readonly nextCursor: string | null } = yield* list(caller(as), { workspaceId: 'acme', limit, cursor })
      ids.push(...page.items.map((i) => i.id))
      if (page.nextCursor === null) return ids
      cursor = page.nextCursor
    }
    return assert.fail('pagination did not end')
  })

/**
 * acme: owner bob, members max (the sharer) and gail (the recipient), `pa` an archived project, `pr` a restricted one
 * (a file grant still opens its files). Every file gets a grant from max to gail, at a time drawn from a few values (ties
 * included); files in `pa` are dropped by the permission check, after the query. The first file is always in `pa`.
 */
const seedPattern = (random: () => number, count: number) =>
  Effect.gen(function* () {
    for (const id of ['bob', 'max', 'gail']) yield* seedUser(id)
    yield* seedWorkspace('acme', 'bob')
    yield* seedMember('acme', 'max', 'member')
    yield* seedMember('acme', 'gail', 'member')
    yield* seedProject('pr', 'acme', 'bob', 'restricted')
    yield* seedProject('pa', 'acme', 'bob')
    yield* Db.use((db) => db.use((d) => d.update(schema.projects).set({ archivedAt: at(T0 - 60) }).where(eq(schema.projects.id, 'pa'))))
    for (let i = 0; i < count; i++) {
      const id = `f${String(i).padStart(2, '0')}`
      const place = random()
      yield* seedFile(id, 'bob', 'acme', i === 0 || place < 0.35 ? 'pa' : place < 0.5 ? 'pr' : null)
      const sharedAt = at(T0 - 1000 + Math.floor(random() * 6) * 10)
      yield* Db.use((db) => db.use((d) => d.insert(schema.fileAccess).values({
        workspaceId: 'acme', fileId: id, userId: 'gail', level: 'view', expiresAt: null, grantedByUserId: 'max', source: 'grant', createdAt: sharedAt, updatedAt: sharedAt,
      })))
    }
  })

const run = <A, E, R>(body: Effect.Effect<A, E, R>) => TestClock.setTime(T0 * 1000).pipe(Effect.andThen(body), Effect.provide(programLayer()))

describe('shared lists: concatenated pages equal the whole filtered list', () => {
  for (const [name, list, as] of [['shared with me', listSharedWithMe, 'gail'], ['shared by me', listSharedByMe, 'max']] as const) {
    for (let seed = 1; seed <= 12; seed++) {
      it.effect(`${name}, seed ${seed}`, () =>
        run(Effect.gen(function* () {
          const random = mulberry32(seed * 7919)
          const count = 3 + Math.floor(random() * 30)
          yield* seedPattern(random, count)
          const whole = yield* walk(list, as, 50)
          assert.isBelow(whole.length, count, 'some rows are dropped after the query')
          for (const limit of [1, 2, 3, 5, 8]) {
            const paged = yield* walk(list, as, limit)
            assert.deepStrictEqual(paged, whole, `limit ${limit}`)
          }
        })))
    }
  }

  it.effect('a run of dropped rows longer than a page does not end the list (the case that lost shares)', () =>
    run(Effect.gen(function* () {
      for (const id of ['bob', 'max', 'gail']) yield* seedUser(id)
      yield* seedWorkspace('acme', 'bob')
      yield* seedMember('acme', 'max', 'member')
      yield* seedMember('acme', 'gail', 'member')
      yield* seedProject('pa', 'acme', 'bob')
      yield* Db.use((db) => db.use((d) => d.update(schema.projects).set({ archivedAt: at(T0 - 60) }).where(eq(schema.projects.id, 'pa'))))
      // Newest first: five hidden files, then one visible one.
      for (let i = 0; i < 6; i++) {
        yield* seedFile(`f${i}`, 'bob', 'acme', i < 5 ? 'pa' : null)
        yield* Db.use((db) => db.use((d) => d.insert(schema.fileAccess).values({
          workspaceId: 'acme', fileId: `f${i}`, userId: 'gail', level: 'view', expiresAt: null, grantedByUserId: 'max', source: 'grant', createdAt: at(T0 - i * 10), updatedAt: at(T0 - i * 10),
        })))
      }
      assert.deepStrictEqual(yield* walk(listSharedWithMe, 'gail', 2), ['f5'])
      const first = yield* listSharedWithMe(caller('gail'), { workspaceId: 'acme', limit: 2, cursor: null })
      assert.deepStrictEqual(first.items.map((i) => i.id), ['f5'], 'the first page is filled from later rows, never empty while more exist')
    })))
})
