import { and, desc, eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import * as schema from '../db/schema'
import { decidePermission } from '../permissions'
import type { SharedByMeItem, SharedPage, SharedWithMeItem } from '../../shared/fileViews'
import { Db } from '../services/Db'
import { decodeCursor, encodeCursor } from './activity'
import { fileGrantsOf, loadScope, scopedInput } from './fileContext'
import { type Caller, toSeconds } from './shared'

const isLevel = (value: string | undefined): value is SharedWithMeItem['level'] =>
  value === 'view' || value === 'comment' || value === 'download' || value === 'edit'

type Position = { readonly createdAt: number; readonly id: string }
const FILL_ROUNDS = 10

/**
 * One page of a list whose rows still go through permissions.ts after the query (review 2026-12-07 S-F8). Reads `limit + 1`
 * rows after the cursor, keeps the allowed ones, and reads on (at most 10 times) until the page holds `limit` items or the
 * rows run out. The next cursor is the last row consumed, kept or dropped, so dropped rows never end the list early and
 * never come back.
 */
const fillPage = <Row, Item, E, R>(input: {
  readonly limit: number
  readonly after: Position | null
  readonly read: (after: Position | null, count: number) => Effect.Effect<ReadonlyArray<Row>, E, R>
  /** One entry per row, `undefined` for a row the caller may not see. */
  readonly keep: (rows: ReadonlyArray<Row>) => Effect.Effect<ReadonlyArray<Item | undefined>, E, R>
  readonly positionOf: (row: Row) => Position
}) =>
  Effect.gen(function* () {
    const items: Array<Item> = []
    let after = input.after
    const page = (more: boolean): SharedPage<Item> => ({ items, nextCursor: more && after !== null ? encodeCursor(after.createdAt, after.id) : null })
    for (let round = 0; round < FILL_ROUNDS; round++) {
      const rows = yield* input.read(after, input.limit + 1)
      const kept = yield* input.keep(rows)
      for (const [i, row] of rows.entries()) {
        if (items.length === input.limit) return page(true)
        after = input.positionOf(row)
        const item = kept[i]
        if (item !== undefined) items.push(item)
      }
      if (rows.length <= input.limit) return page(false)
    }
    return page(true)
  })

/**
 * Files other people shared with the caller in this workspace (docs/09 §5.1): the caller's live `grant` rows (not the
 * uploader row), newest grant first, on files that are uploaded and not trashed. Each row still goes through
 * permissions.ts `view`. The shape is the same for guests and members and carries no project or version detail. One
 * query for the page, one for the caller's grants. `limit` is at most 50 (bound-parameter budget of the grant look-up).
 */
export const listSharedWithMe = Effect.fn('listSharedWithMe')(function* (
  caller: Caller,
  input: { readonly workspaceId: string; readonly limit: number; readonly cursor: string | null },
) {
  const scope = yield* loadScope(caller, input.workspaceId)
  const after = input.cursor === null ? null : yield* decodeCursor(input.cursor)
  const db = yield* Db
  const f = schema.files
  const a = schema.fileAccess
  return yield* fillPage({
    limit: input.limit,
    after,
    read: (from, count) => db.use((d) =>
      d.select({
        id: f.id, name: f.name, extension: f.extension, size: f.size, projectId: f.projectId, isDeleted: f.isDeleted, updatedAt: f.updatedAt,
        hasThumbnail: sql<number>`${f.thumbnailR2Key} IS NOT NULL`, sharedAt: a.createdAt, sharedBy: schema.user.name,
      }).from(a)
        .innerJoin(f, and(eq(f.id, a.fileId), eq(f.workspaceId, a.workspaceId)))
        .leftJoin(schema.user, eq(schema.user.id, a.grantedByUserId))
        .where(and(
          eq(a.workspaceId, input.workspaceId), eq(a.userId, caller.userId), eq(a.source, 'grant'),
          eq(f.isDeleted, false), eq(f.status, 'uploaded'),
          sql`(${a.expiresAt} IS NULL OR ${a.expiresAt} > ${scope.now})`,
          from === null ? undefined : sql`(${a.createdAt} < ${from.createdAt} OR (${a.createdAt} = ${from.createdAt} AND ${f.id} < ${from.id}))`,
        ))
        .orderBy(desc(a.createdAt), desc(f.id))
        .limit(count),
    ),
    keep: (rows) => fileGrantsOf(input.workspaceId, caller.userId, rows.map((r) => r.id)).pipe(Effect.map((grants) => rows.map((row): SharedWithMeItem | undefined => {
      const grant = grants.get(row.id)
      const base = scopedInput(scope, row, grant)
      const level = grant?.grant.level
      if (base === undefined || grant === undefined || !isLevel(level) || !decidePermission({ ...base, action: { kind: 'view' } }).allowed) return undefined
      return {
        id: row.id, name: row.name, extension: row.extension, size: row.size, updatedAt: toSeconds(row.updatedAt),
        thumbnailAvailable: row.hasThumbnail === 1, level, expiresAt: grant.grant.expiresAt,
        sharedAt: toSeconds(row.sharedAt), sharedBy: row.sharedBy === null ? null : { displayName: row.sharedBy },
      }
    }))),
    positionOf: (row) => ({ createdAt: toSeconds(row.sharedAt), id: row.id }),
  })
})

/**
 * Files the caller shared (docs/09 §5.1): files that carry a live grant the caller gave, or an active link the caller
 * created. One row per file with the counts, newest share first. The recipients' names are not listed here (the share
 * dialog has them); only the caller's own records, so a guest or a member with nothing shared gets an empty page. Each
 * file still goes through `view`.
 */
export const listSharedByMe = Effect.fn('listSharedByMe')(function* (
  caller: Caller,
  input: { readonly workspaceId: string; readonly limit: number; readonly cursor: string | null },
) {
  const scope = yield* loadScope(caller, input.workspaceId)
  const after = input.cursor === null ? null : yield* decodeCursor(input.cursor)
  const db = yield* Db
  const f = schema.files
  const me = caller.userId
  const now = scope.now
  const liveGrant = sql`g.fileId = ${f.id} AND g.grantedByUserId = ${me} AND g.source = 'grant' AND g.userId <> ${me} AND (g.expiresAt IS NULL OR g.expiresAt > ${now})`
  const liveLink = sql`l.fileId = ${f.id} AND l.createdByUserId = ${me} AND l.revokedAt IS NULL AND (l.expiresAt IS NULL OR l.expiresAt > ${now})
    AND (l.legacyMaxExpiresAt IS NULL OR l.legacyMaxExpiresAt > ${now})`
  const sharedAt = sql<number>`MAX(COALESCE((SELECT max(g.createdAt) FROM file_access g WHERE ${liveGrant}), 0), COALESCE((SELECT max(l.createdAt) FROM share_links l WHERE ${liveLink}), 0))`
  const where = (from: Position | null) => and(
    eq(f.workspaceId, input.workspaceId), eq(f.isDeleted, false), eq(f.status, 'uploaded'),
    sql`(EXISTS (SELECT 1 FROM file_access g WHERE ${liveGrant}) OR EXISTS (SELECT 1 FROM share_links l WHERE ${liveLink}))`,
    from === null ? undefined : sql`(${sharedAt} < ${from.createdAt} OR (${sharedAt} = ${from.createdAt} AND ${f.id} < ${from.id}))`,
  )
  return yield* fillPage({
    limit: input.limit,
    after,
    read: (from, count) => db.use((d) =>
      d.select({
        id: f.id, name: f.name, extension: f.extension, size: f.size, projectId: f.projectId, isDeleted: f.isDeleted, updatedAt: f.updatedAt,
        hasThumbnail: sql<number>`${f.thumbnailR2Key} IS NOT NULL`, sharedAt,
        grants: sql<number>`(SELECT count(*) FROM file_access g WHERE ${liveGrant})`,
        linkActive: sql<number>`EXISTS (SELECT 1 FROM share_links l WHERE ${liveLink})`,
      }).from(f)
        .where(where(from))
        .orderBy(desc(sharedAt), desc(f.id))
        .limit(count),
    ),
    keep: (rows) => fileGrantsOf(input.workspaceId, me, rows.map((r) => r.id)).pipe(Effect.map((grants) => rows.map((row): SharedByMeItem | undefined => {
      const base = scopedInput(scope, row, grants.get(row.id))
      if (base === undefined || !decidePermission({ ...base, action: { kind: 'view' } }).allowed) return undefined
      return {
        id: row.id, name: row.name, extension: row.extension, size: row.size, updatedAt: toSeconds(row.updatedAt),
        thumbnailAvailable: row.hasThumbnail === 1, grants: row.grants, linkActive: row.linkActive === 1, sharedAt: row.sharedAt,
      }
    }))),
    positionOf: (row) => ({ createdAt: row.sharedAt, id: row.id }),
  })
})
