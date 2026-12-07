import { assert, describe, it } from '@effect/vitest'
import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { TestClock } from 'effect/testing'
import * as schema from '../db/schema'
import { ACCESS_LEVELS } from '../permissions'
import { Db } from '../services/Db'
import { programLayer, seedFile, seedMember, seedProject, seedUser, seedWorkspace, T0 } from '../testing/fixtures'
import { mergeGuestGrant } from './shared'

/**
 * Review 2026-12-07 S-F7: the guest grant merge is monotonic. For every level pair and every state of the existing row,
 * the result is never weaker than a live existing grant, and an expired one never comes back with its old level.
 */
const DAY = 86400
const at = (seconds: number) => new Date(seconds * 1000)
const rank = (level: string) => ACCESS_LEVELS.indexOf(level as (typeof ACCESS_LEVELS)[number]) + 1
const states = [
  { name: 'live, longer', expiresAt: T0 + 30 * DAY, live: true },
  { name: 'live, shorter', expiresAt: T0 + 2 * DAY, live: true },
  { name: 'expired', expiresAt: T0 - DAY, live: false },
] as const
const INCOMING_EXPIRY = T0 + 7 * DAY

const run = <A, E, R>(body: Effect.Effect<A, E, R>) => TestClock.setTime(T0 * 1000).pipe(Effect.andThen(body), Effect.provide(programLayer()))

const world = Effect.gen(function* () {
  for (const id of ['bob', 'eve', 'ada']) yield* seedUser(id)
  yield* seedWorkspace('acme', 'bob')
  yield* seedMember('acme', 'eve', 'guest')
  yield* seedFile('f1', 'bob', 'acme')
  yield* seedProject('p1', 'acme', 'bob')
})

const mergeInto = (target: 'file' | 'project', existing: { level: string; expiresAt: number } | null, incomingLevel: string) =>
  Effect.gen(function* () {
    const db = yield* Db
    const incoming = { level: incomingLevel, expiresAt: at(INCOMING_EXPIRY), grantedByUserId: 'ada', at: at(T0) }
    const base = { workspaceId: 'acme', userId: 'eve', createdAt: at(T0 - DAY), updatedAt: at(T0 - DAY) }
    if (target === 'file') {
      const t = schema.fileAccess
      yield* db.use((d) => d.delete(t))
      if (existing !== null) {
        yield* db.use((d) => d.insert(t).values({ ...base, fileId: 'f1', source: 'grant', grantedByUserId: 'bob', level: existing.level as 'view', expiresAt: at(existing.expiresAt) }))
      }
      yield* db.use((d) => d.insert(t).values({ ...base, fileId: 'f1', source: 'grant', grantedByUserId: 'ada', level: incomingLevel as 'view', expiresAt: incoming.expiresAt })
        .onConflictDoUpdate({ target: [t.fileId, t.userId], set: mergeGuestGrant(t, incoming, T0), setWhere: eq(t.source, 'grant') }))
      return (yield* db.use((d) => d.select().from(t).where(and(eq(t.fileId, 'f1'), eq(t.userId, 'eve')))))[0]
    }
    const t = schema.projectAccess
    yield* db.use((d) => d.delete(t))
    if (existing !== null) {
      yield* db.use((d) => d.insert(t).values({ ...base, projectId: 'p1', grantedByUserId: 'bob', level: existing.level as 'view', expiresAt: at(existing.expiresAt) }))
    }
    yield* db.use((d) => d.insert(t).values({ ...base, projectId: 'p1', grantedByUserId: 'ada', level: incomingLevel as 'view', expiresAt: incoming.expiresAt })
      .onConflictDoUpdate({ target: [t.projectId, t.userId], set: mergeGuestGrant(t, incoming, T0) }))
    return (yield* db.use((d) => d.select().from(t).where(and(eq(t.projectId, 'p1'), eq(t.userId, 'eve')))))[0]
  })

describe('mergeGuestGrant', () => {
  for (const target of ['file', 'project'] as const) {
    it.effect(`${target}: never lowers a live grant, never revives an expired one (every level pair and state)`, () =>
      run(Effect.gen(function* () {
        yield* world
        let cases = 0
        for (const held of ACCESS_LEVELS) {
          for (const incoming of ['view', 'comment', 'download'] as const) {
            for (const state of states) {
              const row = yield* mergeInto(target, { level: held, expiresAt: state.expiresAt }, incoming)
              const label = `${target} held ${held} (${state.name}) + ${incoming}`
              const expiry = (row?.expiresAt?.getTime() ?? 0) / 1000
              if (state.live) {
                assert.strictEqual(rank(row?.level ?? ''), Math.max(rank(held), rank(incoming)), `${label}: level`)
                assert.strictEqual(expiry, Math.max(state.expiresAt, INCOMING_EXPIRY), `${label}: expiry`)
                assert.strictEqual(row?.grantedByUserId, rank(held) >= rank(incoming) ? 'bob' : 'ada', `${label}: granter`)
              } else {
                assert.deepStrictEqual([row?.level, expiry, row?.grantedByUserId], [incoming, INCOMING_EXPIRY, 'ada'], label)
              }
              cases++
            }
          }
        }
        // No existing row: the invitation as it is.
        const fresh = yield* mergeInto(target, null, 'comment')
        assert.deepStrictEqual([fresh?.level, (fresh?.expiresAt?.getTime() ?? 0) / 1000], ['comment', INCOMING_EXPIRY])
        assert.strictEqual(cases, ACCESS_LEVELS.length * 3 * states.length)
      })))
  }
})
