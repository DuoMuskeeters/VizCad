/**
 * The domain's value lists, each defined once (A-F5): the D1 schema, the permission module, the HTTP boundary schemas
 * and the browser all import them from here. No `effect` here: this module ships to the client too.
 */

/** Workspace roles, strongest first. `guest` only arises from resource invitations. */
export const WORKSPACE_ROLES = ['owner', 'admin', 'member', 'commenter', 'guest'] as const
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number]

/** The internal team: every role but `guest`. */
export const INTERNAL_ROLES = ['owner', 'admin', 'member', 'commenter'] as const satisfies ReadonlyArray<WorkspaceRole>
export type InternalRole = (typeof INTERNAL_ROLES)[number]

/** Roles a member invitation (or a role change) hands out. Ownership only moves by transfer. */
export const INVITABLE_ROLES = ['admin', 'member', 'commenter'] as const satisfies ReadonlyArray<WorkspaceRole>
export type InvitableRole = (typeof INVITABLE_ROLES)[number]

/** Levels a guest can hold. */
export const GUEST_LEVELS = ['view', 'comment', 'download'] as const
export type GuestLevel = (typeof GUEST_LEVELS)[number]

/** Access levels, weakest first. The permission rank and the SQL grant merge both use this order. */
export const ACCESS_LEVELS = [...GUEST_LEVELS, 'edit'] as const
export type AccessLevel = (typeof ACCESS_LEVELS)[number]

/** Levels a share link can carry: a link never comments or edits. */
export const LINK_LEVELS = ['view', 'download'] as const satisfies ReadonlyArray<AccessLevel>
export type LinkLevel = (typeof LINK_LEVELS)[number]

/** Where a file grant comes from. An `uploader` grant never applies to a guest. */
export const FILE_ACCESS_SOURCES = ['uploader', 'grant'] as const
export type FileAccessSource = (typeof FILE_ACCESS_SOURCES)[number]

export const PROJECT_ACCESS_MODES = ['team', 'restricted'] as const
export type ProjectAccessMode = (typeof PROJECT_ACCESS_MODES)[number]

export const WORKSPACE_KINDS = ['personal', 'company'] as const
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number]

/** Legal documents (the CMS `legal_documents` kinds and the `/legal/{kind}` pages). */
export const LEGAL_KINDS = ['privacy', 'terms', 'cookies', 'subprocessors', 'kvkk'] as const

/** A type guard for one of the list's values: `isOneOf(LOCALES)(value)` instead of `(LOCALES as …).includes(value)`. */
export const isOneOf =
  <const T>(list: ReadonlyArray<T>) =>
  (value: unknown): value is T =>
    list.some((item) => item === value)

/** The `default` of an exhaustive switch: a new case fails `tsc` here; at run time an unknown value gets `fallback`. */
export const unreachable = <T>(_value: never, fallback: T): T => fallback
