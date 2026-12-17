import { and, eq, sql } from 'drizzle-orm'
import { Effect, Option } from 'effect'
import type { ProjectAccessMode } from '#/shared/domain'
import * as schema from '../db/schema'
import { ResourceUnavailable } from '../errors'
import { type Database, Db } from '../services/Db'
import { toUnixSeconds } from '../time'

/**
 * A batch statement that saves the file's current state as version `versionNumber` (a `file_versions` row). Every
 * column is read from `files` when the statement runs, not from a row read before the call's R2 checks: a thumbnail or
 * a GLB derivative that lands in between moves into the snapshot instead of being lost (docs/11 Faz 5b note). Matches
 * only while the file is still on `r2Key`; the caller's guard makes a mismatch abort the batch.
 */
export const snapshotCurrentVersion = (d: Database, input: {
  readonly snapshotId: string
  readonly fileId: string
  readonly r2Key: string
  readonly versionNumber: number
  readonly at: number
}) => {
  const f = schema.files
  return d.insert(schema.fileVersions).select(
    d.select({
      id: sql<string>`${input.snapshotId}`.as('id'),
      fileId: f.id,
      versionNumber: sql<number>`${input.versionNumber}`.as('versionNumber'),
      r2Key: f.r2Key,
      size: f.size,
      changeNote: sql<string | null>`NULL`.as('changeNote'),
      uploadedByUserId: sql<string>`COALESCE(${f.currentUploadedByUserId}, ${f.userId})`.as('uploadedByUserId'),
      createdAt: sql<number>`${input.at}`.as('createdAt'),
      contentEtag: f.contentEtag,
      thumbnailR2Key: f.thumbnailR2Key,
      derivativeR2Key: f.derivativeR2Key,
      derivativeState: f.derivativeState,
      derivativeMeta: f.derivativeMeta,
    }).from(f).where(and(eq(f.id, input.fileId), eq(f.r2Key, input.r2Key))),
  )
}

/** Write-time recheck that a project is live and still in the mode the decision was made for. */
export const projectStill = (projectId: string, accessMode: ProjectAccessMode) =>
  sql`EXISTS (SELECT 1 FROM projects WHERE id = ${projectId} AND archivedAt IS NULL AND accessMode = ${accessMode})`

/** The caller's live grant on a project (for permission input). */
export const projectGrantOf = Effect.fnUntraced(function* (workspaceId: string, projectId: string, userId: string) {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d.select().from(schema.projectAccess)
      .where(and(eq(schema.projectAccess.workspaceId, workspaceId), eq(schema.projectAccess.projectId, projectId), eq(schema.projectAccess.userId, userId)))
      .limit(1),
  )
  return Option.fromNullishOr(rows[0]).pipe(
    Option.map((g) => ({ workspaceId: g.workspaceId, projectId: g.projectId, userId: g.userId, level: g.level, expiresAt: g.expiresAt === null ? null : toUnixSeconds(g.expiresAt) })),
    Option.getOrUndefined,
  )
})

export const fileGrantOf = Effect.fnUntraced(function* (workspaceId: string, fileId: string, userId: string) {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d.select().from(schema.fileAccess)
      .where(and(eq(schema.fileAccess.workspaceId, workspaceId), eq(schema.fileAccess.fileId, fileId), eq(schema.fileAccess.userId, userId)))
      .limit(1),
  )
  return Option.fromNullishOr(rows[0]).pipe(
    Option.map((g) => ({ workspaceId: g.workspaceId, fileId: g.fileId, userId: g.userId, level: g.level, source: g.source, expiresAt: g.expiresAt === null ? null : toUnixSeconds(g.expiresAt) })),
    Option.getOrUndefined,
  )
})

export type ProjectRow = typeof schema.projects.$inferSelect

/** A project of this workspace, or ResourceUnavailable (same answer for another workspace's id). */
export const loadProject = Effect.fnUntraced(function* (workspaceId: string, projectId: string) {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d.select().from(schema.projects).where(and(eq(schema.projects.id, projectId), eq(schema.projects.workspaceId, workspaceId))).limit(1),
  )
  const row = rows[0]
  if (row === undefined) return yield* new ResourceUnavailable()
  return row
})

export type FileRow = Pick<typeof schema.files.$inferSelect, 'id' | 'workspaceId' | 'projectId' | 'isDeleted' | 'status'>

export const loadFile = Effect.fnUntraced(function* (workspaceId: string, fileId: string) {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d.select({ id: schema.files.id, workspaceId: schema.files.workspaceId, projectId: schema.files.projectId, isDeleted: schema.files.isDeleted, status: schema.files.status })
      .from(schema.files).where(and(eq(schema.files.id, fileId), eq(schema.files.workspaceId, workspaceId))).limit(1),
  )
  const row = rows[0]
  if (row === undefined) return yield* new ResourceUnavailable()
  return row
})
