import { describe, expect, expectTypeOf, it } from 'vitest'
import { makeCmsCall } from '#/admin/api'
import type { InvitationDetails as ServerInvitationDetails } from '#/server/programs/invitations'
import type { GuestLevel } from '#/shared/domain'
import type { LinkFileView, ResolvedLink } from '#/shared/fileViews'
import { type AppOutput, makeCall } from './api'
import { type LinkFileView as ShareLinkFileView, makeShareCall, type ResolvedLink as ShareResolvedLink, sendPassword } from './share/api'
import type { RemovalPreview } from './team/RemovalPreview'
import type { PagedOperation, PagedOperationOf } from './usePagedList'

/**
 * The client↔server contract (A-F1): operation names, bodies and results come from the server's operation tables.
 * The `@ts-expect-error` lines are the test: `pnpm typecheck` fails if any of them starts to compile.
 */
const recorder = () => {
  const sent: { url: string; body: unknown }[] = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body)) })
    return Response.json({ ok: true, data: { fileId: 'f1', name: 'b.step' } })
  }) as typeof fetch
  return { sent, fetcher }
}

describe('typed API contract', () => {
  it('rejects unknown operations, wrong bodies and wrong result fields at compile time', async () => {
    const { sent, fetcher } = recorder()
    const call = makeCall(fetcher)
    const cms = makeCmsCall(fetcher)
    const share = makeShareCall(fetcher)
    const typeErrors = () => {
      // @ts-expect-error: no such operation
      void call('renameFiles', { workspaceId: 'w', fileId: 'f', name: 'n' })
      // @ts-expect-error: `name` is required
      void call('renameFile', { workspaceId: 'w', fileId: 'f' })
      // @ts-expect-error: unknown body field (the server answers 400 for it)
      void call('renameFile', { workspaceId: 'w', fileId: 'f', name: 'n', extra: true })
      // @ts-expect-error: wrong field type
      void call('listFiles', { workspaceId: 'w', limit: '30' })
      // @ts-expect-error: no such admin operation
      void cms('listPost', {})
      // @ts-expect-error: `level` is a link level
      void call('createShareLink', { workspaceId: 'w', fileId: 'f', level: 'edit' })
      // @ts-expect-error: `workspaceId` is required on switchWorkspace
      void call('switchWorkspace', {})
      // @ts-expect-error: unknown body field on switchWorkspace
      void call('switchWorkspace', { bogus: 123 })
      // @ts-expect-error: no-body operations reject extra keys
      void call('listMyWorkspaces', { extra: 1 })
      // @ts-expect-error: no-body operations reject extra keys
      void call('currentWorkspace', { workspaceId: 'w' })
      // @ts-expect-error: no-body operations reject extra keys
      void call('completeOnboarding', { done: true })
      // @ts-expect-error: unknown share post route
      void share('bogus', { token: 't' })
      // @ts-expect-error: share resolve requires token and rejects extra keys
      void share('resolve', { token: 't', extra: 1 })
      // @ts-expect-error: share password requires password
      void share('password', { token: 't' })
    }
    expect(typeof typeErrors).toBe('function')

    const result = await call('renameFile', { workspaceId: 'w', fileId: 'f1', name: 'b.step' })
    expectTypeOf(result).toExtend<{ ok: true; data: AppOutput<'renameFile'> } | { ok: false }>()
    if (result.ok) {
      expectTypeOf(result.data.name).toEqualTypeOf<string>()
      // @ts-expect-error: not a field of the result
      void result.data.title
    }
    expect(sent).toEqual([{ url: '/api/app/renameFile', body: { workspaceId: 'w', fileId: 'f1', name: 'b.step' } }])
    expectTypeOf<RemovalPreview>().toEqualTypeOf<AppOutput<'previewMemberRemoval'>>()
    expectTypeOf<ShareLinkFileView>().toEqualTypeOf<LinkFileView>()
    expectTypeOf<ShareResolvedLink>().toEqualTypeOf<ResolvedLink>()
    expectTypeOf<Extract<Awaited<ReturnType<typeof sendPassword>>, { ok: true }>['data']>().toEqualTypeOf<{ readonly verified: true }>()
    expectTypeOf<ServerInvitationDetails['level']>().toEqualTypeOf<GuestLevel | null>()
    expectTypeOf<Extract<AppOutput<'getInvitation'>, { readonly kind: 'member' | 'guest' }>['level']>().toEqualTypeOf<GuestLevel | null>()
    type MockPagedApi = {
      good: { readonly input: { readonly cursor?: string | null | undefined }; readonly output: { readonly items: readonly { readonly id: string }[]; readonly nextCursor: string | null } }
      numericCursor: { readonly input: { readonly cursor?: number | undefined }; readonly output: { readonly items: readonly { readonly id: string }[]; readonly nextCursor: string | null } }
      noCursor: { readonly input: { readonly workspaceId: string }; readonly output: { readonly items: readonly { readonly id: string }[]; readonly nextCursor: string | null } }
    }
    expectTypeOf<PagedOperationOf<MockPagedApi>>().toEqualTypeOf<'good'>()
    expectTypeOf<PagedOperation>().toEqualTypeOf<'listFiles' | 'listTrash' | 'listComments' | 'listFileActivity' | 'listSharedWithMe' | 'listSharedByMe' | 'listActivity'>()
  })
})
