import { Effect } from 'effect'
import { LastOwner, PermissionDenied, ResourceUnavailable } from '../errors'
import { type DenialReason, decidePermission, type PermissionInput, type WorkspaceRole } from '../permissions'
import type { Caller } from './ids'
import type { FileRow, ProjectRow } from './loaders'

export const permissionActor = (caller: Caller, workspaceId: string, role: WorkspaceRole) =>
  ({ kind: 'member', userId: caller.userId, workspaceId, role, emailVerified: caller.emailVerified }) as const

const hidden: ReadonlySet<DenialReason> = new Set([
  'RESOURCE_UNAVAILABLE', 'TENANT_MISMATCH', 'NO_MEMBERSHIP', 'VERSION_UNAVAILABLE', 'LINK_EXPIRED', 'LINK_REVOKED', 'LINK_PROOF_REQUIRED',
])

/** Runs permissions.ts (the only place with rules) and turns a denial into a tagged error. */
export const authorize = (input: PermissionInput): Effect.Effect<void, LastOwner | ResourceUnavailable | PermissionDenied> => {
  const decision = decidePermission(input)
  if (decision.allowed) return Effect.void
  if (decision.reason === 'LAST_OWNER') return Effect.fail(new LastOwner())
  if (hidden.has(decision.reason)) return Effect.fail(new ResourceUnavailable())
  return Effect.fail(new PermissionDenied({ reason: decision.reason }))
}

/** `{ [key]: value }` or `{}`: optional properties without `undefined` (exactOptionalPropertyTypes). */
export const opt = <K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }

export const projectForPermission = (p: ProjectRow) => ({
  id: p.id,
  workspaceId: p.workspaceId,
  accessMode: p.accessMode,
  archived: p.archivedAt !== null,
  createdByUserId: p.createdByUserId,
  creatorManagerUserId: p.creatorManagerUserId,
})

export const fileForPermission = (f: FileRow, workspaceId: string) => ({
  id: f.id,
  workspaceId,
  projectId: f.projectId,
  trashed: f.isDeleted,
  // Versions arrive in Faz 4; until then an uploaded file counts as having a ready current version.
  currentReadyVersionId: f.status === 'uploaded' ? f.id : null,
})
