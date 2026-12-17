import { type AnyColumn, and, eq, or, type SQL, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { INTERNAL_ROLES, type AccessLevel } from '#/shared/domain'
import * as schema from '../../db/schema'
import { type DbError, WorkspaceUnavailable } from '../../errors'
import { ACCESS_LEVELS, type WorkspaceRole } from '../../permissions'
import { isBanned } from '../../services/auth/accountStatus'
import { Db } from '../../services/Db'
import { toUnixSeconds } from '../../time'

interface WorkspaceRow {
  readonly id: string
  readonly name: string
  readonly kind: 'personal' | 'company'
  readonly archived: boolean
}

const list = (values: ReadonlyArray<string>) => sql.join(values.map((v) => sql`${v}`), sql`, `)

const INTERNAL_ROLE_LIST = sql`(${list(INTERNAL_ROLES)})`

/** The workspace and the caller's current role in it. Missing, archived or no membership: one answer. */
export const requireMembership = Effect.fnUntraced(function* (workspaceId: string, userId: string) {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d
      .select({ id: schema.organization.id, name: schema.organization.name, kind: schema.organization.kind, archivedAt: schema.organization.archivedAt, role: schema.member.role })
      .from(schema.organization)
      .innerJoin(schema.member, and(eq(schema.member.organizationId, schema.organization.id), eq(schema.member.userId, userId)))
      .where(eq(schema.organization.id, workspaceId))
      .limit(1),
  )
  const row = rows[0]
  if (row === undefined || row.archivedAt !== null) return yield* new WorkspaceUnavailable()
  const workspace: WorkspaceRow = { id: row.id, name: row.name, kind: row.kind, archived: false }
  return { workspace, role: row.role }
})

/**
 * The workspace columns and join for a core query that already knows the workspace id column, so a hot path (the
 * public share link: every page open and every Range request) gets its workspace in the same D1 round trip without
 * naming the tenancy table itself. Read the selected columns back with `workspaceRowOf`.
 */
export const workspaceJoin = {
  table: schema.organization,
  on: (workspaceIdColumn: AnyColumn) => eq(schema.organization.id, workspaceIdColumn),
  columns: { id: schema.organization.id, name: schema.organization.name, kind: schema.organization.kind, archivedAt: schema.organization.archivedAt },
} as const

export const workspaceRowOf = (row: { readonly id: string; readonly name: string; readonly kind: 'personal' | 'company'; readonly archivedAt: Date | null }): WorkspaceRow =>
  ({ id: row.id, name: row.name, kind: row.kind, archived: row.archivedAt !== null })

/** A workspace's summary by id (including archived ones), or undefined when absent. */
export const workspaceOf = Effect.fnUntraced(function* (workspaceId: string): Effect.fn.Return<WorkspaceRow | undefined, DbError, Db> {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d
      .select({ id: schema.organization.id, name: schema.organization.name, kind: schema.organization.kind, archivedAt: schema.organization.archivedAt })
      .from(schema.organization)
      .where(eq(schema.organization.id, workspaceId))
      .limit(1),
  )
  const row = rows[0]
  return row === undefined ? undefined : { id: row.id, name: row.name, kind: row.kind, archived: row.archivedAt !== null }
})

/** The user's current role in `workspaceId`, or null when they are not a member. */
export const memberRoleOf = Effect.fnUntraced(function* (workspaceId: string, userId: string) {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d
      .select({ role: schema.member.role })
      .from(schema.member)
      .where(and(eq(schema.member.organizationId, workspaceId), eq(schema.member.userId, userId)))
      .limit(1),
  )
  return rows[0]?.role ?? null
})

/** Write-time recheck: the user still has one of `roles` in a live (unarchived) workspace. */
export const stillRole = (workspaceId: string, userId: string, roles: ReadonlyArray<WorkspaceRole>) =>
  sql`EXISTS (SELECT 1 FROM member m JOIN organization o ON o.id = m.organizationId
    WHERE m.organizationId = ${workspaceId} AND m.userId = ${userId} AND o.archivedAt IS NULL
    AND m.role IN (${list(roles)}))`

/** SQL predicate: `userIdColumn` currently holds an internal role (every role in `INTERNAL_ROLES`) in `workspaceId`. */
export const isInternalMemberSql = (workspaceId: string, userIdColumn: AnyColumn) =>
  sql`EXISTS (SELECT 1 FROM member m WHERE m.organizationId = ${workspaceId} AND m.userId = ${userIdColumn} AND m.role IN ${INTERNAL_ROLE_LIST})`

/** SQL subquery counting explicit `file_access` grants on `fileId` held by guests or by internal members. */
export const fileGrantRoleCountSql = (fileId: string, scope: 'guest' | 'internal') =>
  scope === 'guest'
    ? sql`(SELECT count(*) FROM file_access fa JOIN member m ON m.organizationId = fa.workspaceId AND m.userId = fa.userId
        WHERE fa.fileId = ${fileId} AND fa.source = 'grant' AND m.role = 'guest')`
    : sql`(SELECT count(*) FROM file_access fa JOIN member m ON m.organizationId = fa.workspaceId AND m.userId = fa.userId
        WHERE fa.fileId = ${fileId} AND fa.source = 'grant' AND m.role IN ${INTERNAL_ROLE_LIST})`

/** SQL: the guest still has at least one live grant in the workspace (project or file). */
export const liveGuestScope = (workspaceId: string | AnyColumn, userId: string | AnyColumn, now: number) =>
  or(
    sql`EXISTS (SELECT 1 FROM project_access pa JOIN projects p ON p.id = pa.projectId
      WHERE pa.workspaceId = ${workspaceId} AND pa.userId = ${userId} AND pa.expiresAt IS NOT NULL AND pa.expiresAt > ${now}
      AND p.archivedAt IS NULL)`,
    sql`EXISTS (SELECT 1 FROM file_access fa JOIN files f ON f.id = fa.fileId
      WHERE fa.workspaceId = ${workspaceId} AND fa.userId = ${userId} AND fa.expiresAt IS NOT NULL AND fa.expiresAt > ${now}
      AND f.isDeleted = 0
      AND (f.projectId IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id = f.projectId AND p.archivedAt IS NULL)))`,
  )

/**
 * A stored inviter as the account is now: its real address and verification, and whether the platform suspended it
 * (review 2026-12-07 S-F6). `undefined` when the account is gone.
 */
export const accountOf = Effect.fnUntraced(function* (userId: string, now: number) {
  const db = yield* Db
  const u = schema.user
  const [row] = yield* db.use((d) =>
    d.select({ email: u.email, emailVerified: u.emailVerified, banned: u.banned, banExpires: u.banExpires }).from(u).where(eq(u.id, userId)).limit(1),
  )
  return row === undefined ? undefined : { email: row.email, emailVerified: row.emailVerified, suspended: isBanned(row, now * 1000) }
})

/** Write-time condition: the account is not suspended (a ban that has not expired), for guarded batches. */
export const notSuspended = (userId: string, now: number) =>
  sql`NOT EXISTS (SELECT 1 FROM user WHERE id = ${userId} AND banned = 1 AND (banExpires IS NULL OR banExpires > ${now}))`

/** SQL rank of a level column (0 for anything unknown), in permissions.ts order. */
const levelRank = (level: SQL) =>
  sql`(CASE ${level} ${sql.join(ACCESS_LEVELS.map((name, i) => sql`WHEN ${name} THEN ${i + 1}`), sql` `)} ELSE 0 END)`

/**
 * The `ON CONFLICT DO UPDATE` set for a guest grant that arrives on top of an existing row (an accepted invitation): the
 * result is never weaker than the live grant already there, and never a mix of two grants (review 2026-12-07 S-F7).
 * The invitation replaces the row whole (level, expiry, granter) only when the row is no longer live (expired, or no
 * expiry, worth nothing to a guest) or the invitation is at least as strong on both level and expiry; otherwise the row
 * stays as it is. Mixing the higher level of one with the later expiry of the other would create access nobody granted.
 * An explicit grant from the share dialog is a replacement, not a merge, and does not use this.
 */
export const mergeGuestGrant = (
  table: typeof schema.fileAccess | typeof schema.projectAccess,
  incoming: { readonly level: AccessLevel; readonly expiresAt: Date; readonly grantedByUserId: string; readonly at: Date },
  now: number,
) => {
  const live = sql`(${table.expiresAt} IS NOT NULL AND ${table.expiresAt} > ${now})`
  const dominates = sql`(${levelRank(sql`${incoming.level}`)} >= ${levelRank(sql`${table.level}`)} AND ${toUnixSeconds(incoming.expiresAt)} >= ${table.expiresAt})`
  const keeps = sql`(${live} AND NOT ${dominates})`
  return {
    level: sql`CASE WHEN ${keeps} THEN ${table.level} ELSE ${incoming.level} END`,
    expiresAt: sql`CASE WHEN ${keeps} THEN ${table.expiresAt} ELSE ${toUnixSeconds(incoming.expiresAt)} END`,
    grantedByUserId: sql`CASE WHEN ${keeps} THEN ${table.grantedByUserId} ELSE ${incoming.grantedByUserId} END`,
    updatedAt: sql`CASE WHEN ${keeps} THEN ${table.updatedAt} ELSE ${toUnixSeconds(incoming.at)} END`,
  }
}
