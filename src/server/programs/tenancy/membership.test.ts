import { assert, describe, it } from '@effect/vitest'
import { eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import * as schema from '../../db/schema'
import { Db } from '../../services/Db'
import { programLayer, seedFile, seedFileGrant, seedMember, seedUser, seedWorkspace } from '../../testing/fixtures'
import { fileGrantRoleCountSql, memberRoleOf, workspaceOf } from './membership'

const run = <A, E, R>(body: Effect.Effect<A, E, R>) => body.pipe(Effect.provide(programLayer()))

describe('tenancy/membership', () => {
  it.effect('workspaceOf returns live, archived, and missing workspaces accurately', () =>
    run(Effect.gen(function* () {
      yield* seedUser('bob')
      yield* seedWorkspace('acme', 'bob')
      const live = yield* workspaceOf('acme')
      assert.deepStrictEqual(live, { id: 'acme', name: 'Workspace acme', kind: 'company', archived: false })
      yield* Db.use((db) => db.use((d) => d.update(schema.organization).set({ archivedAt: new Date(1000) }).where(eq(schema.organization.id, 'acme'))))
      const archived = yield* workspaceOf('acme')
      assert.deepStrictEqual(archived, { id: 'acme', name: 'Workspace acme', kind: 'company', archived: true })
      assert.strictEqual(yield* workspaceOf('missing'), undefined)
    })))

  it.effect('memberRoleOf returns the workspace role or null for non-members', () =>
    run(Effect.gen(function* () {
      yield* seedUser('bob')
      yield* seedUser('ada')
      yield* seedUser('eve')
      yield* seedWorkspace('acme', 'bob')
      yield* seedMember('acme', 'ada', 'guest')
      assert.strictEqual(yield* memberRoleOf('acme', 'bob'), 'owner')
      assert.strictEqual(yield* memberRoleOf('acme', 'ada'), 'guest')
      assert.strictEqual(yield* memberRoleOf('acme', 'eve'), null)
    })))

  it.effect('fileGrantRoleCountSql counts guest and internal explicit grants separately', () =>
    run(Effect.gen(function* () {
      yield* seedUser('bob')
      yield* seedUser('max')
      yield* seedUser('eve')
      yield* seedWorkspace('acme', 'bob')
      yield* seedMember('acme', 'max', 'member')
      yield* seedMember('acme', 'eve', 'guest')
      yield* seedFile('f1', 'bob', 'acme')
      yield* seedFileGrant('f1', 'max', 'acme', 'download')
      yield* seedFileGrant('f1', 'eve', 'acme', 'view')
      const counts = yield* Db.use((db) => db.use((d) =>
        d.get<{ guest: number; internal: number }>(sql`SELECT ${fileGrantRoleCountSql('f1', 'guest')} AS guest, ${fileGrantRoleCountSql('f1', 'internal')} AS internal`),
      ))
      assert.deepStrictEqual(counts, { guest: 1, internal: 1 })
    })))
})
