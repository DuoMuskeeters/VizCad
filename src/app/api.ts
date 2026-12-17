/** Browser client for `POST /api/app/<operation>` (src/server/http/app.ts). No `effect` here: this code ships to the client. */
import type { AppApi } from '#/server/http/app'
import type { WorkspaceRole } from '#/server/permissions'

/** Operation names, request bodies and results come from the server's table (`import type`: erased from the bundle). */
export type AppOperation = keyof AppApi
export type AppInput<K extends AppOperation> = AppApi[K]['input']
export type AppOutput<K extends AppOperation> = AppApi[K]['output']

export type AppFailure = {
  readonly ok: false
  /** 0 = the request never reached the server. */
  readonly status: number
  /** Tagged error name from the server (`SeatLimitReached`, `WriteConflict` …), or `Network` / `Unknown`. */
  readonly error: string
  /** Only the user-safe permission reasons the server lets through (`LAST_OWNER`, `ROLE_LIMIT` …). */
  readonly reason?: string
}

export type AppResult<T> = { readonly ok: true; readonly data: T } | AppFailure

export type Call = <K extends AppOperation>(operation: K, body: AppInput<K>) => Promise<AppResult<AppOutput<K>>>

const readJson = async (response: Response): Promise<Record<string, unknown>> => {
  try {
    const body: unknown = await response.json()
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export const makeCall =
  (fetcher: typeof fetch = (...args) => fetch(...args)): Call =>
  async <K extends AppOperation>(operation: K, body: AppInput<K>): Promise<AppResult<AppOutput<K>>> => {
    try {
      const response = await fetcher(`/api/app/${operation}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await readJson(response)
      if (response.ok && json['ok'] === true) return { ok: true, data: json['data'] as AppOutput<K> }
      const error = typeof json['error'] === 'string' ? json['error'] : 'Unknown'
      const reason = typeof json['reason'] === 'string' ? json['reason'] : undefined
      return { ok: false, status: response.status, error, ...(reason ? { reason } : {}) }
    } catch {
      return { ok: false, status: 0, error: 'Network' }
    }
  }

export type SessionUser = { readonly id: string; readonly name: string; readonly email: string }

/** The signed-in user from better-auth's `get-session`, or null when there is no session. */
export const readSessionUser = async (fetcher: typeof fetch = (...args) => fetch(...args)): Promise<SessionUser | null | 'error'> => {
  try {
    const response = await fetcher('/api/auth/get-session', { credentials: 'same-origin' })
    if (!response.ok) return response.status === 401 ? null : 'error'
    const body: unknown = await response.json().catch(() => null)
    if (typeof body !== 'object' || body === null) return null
    const user = (body as { user?: unknown }).user
    if (typeof user !== 'object' || user === null) return null
    const { id, name, email } = user as Record<string, unknown>
    if (typeof id !== 'string' || typeof email !== 'string') return null
    return { id, name: typeof name === 'string' && name !== '' ? name : email, email }
  } catch {
    return 'error'
  }
}

export type Role = WorkspaceRole

export type WorkspaceSummary = AppOutput<'listMyWorkspaces'>[number]
export type TeamData = AppOutput<'listMembers'>
export type MemberView = TeamData['members'][number]
export type InvitationView = TeamData['invitations'][number]
export type Usage = NonNullable<TeamData['usage']>['seats']
/** The card of `getInvitation` (src/server/programs/invitations.ts). */
export type InvitationDetails = AppOutput<'getInvitation'>
