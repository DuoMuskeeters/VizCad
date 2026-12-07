// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { SessionProvider } from './session'
import { usePagedList } from './usePagedList'

type Row = { id: string }
type Reply = { items: Row[]; nextCursor: string | null }

/** A fake `/api/app` whose answers the test releases one by one, in any order. */
const fakeServer = () => {
  const pending: { operation: string; body: Record<string, unknown>; answer: (reply: Reply) => void }[] = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/api/auth/get-session')) return new Response(JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'A', email: 'a@b.co', emailVerified: true } }), { headers: { 'content-type': 'application/json' } })
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    return new Promise<Response>((resolve) => {
      pending.push({ operation: url.slice('/api/app/'.length), body, answer: (reply) => resolve(new Response(JSON.stringify({ ok: true, data: reply }), { headers: { 'content-type': 'application/json' } })) })
    })
  }) as typeof fetch
  const wrapper = ({ children }: { children: ReactNode }) => <SessionProvider fetcher={fetcher}>{children}</SessionProvider>
  const next = async () => {
    await waitFor(() => expect(pending.length).toBeGreaterThan(0))
    return pending.shift()!
  }
  return { wrapper, pending, next }
}

const rows = (...ids: string[]) => ids.map((id) => ({ id }))
const ids = (state: ReturnType<typeof usePagedList<Row>>['state']) => (state.status === 'ready' ? state.items.map((row) => row.id) : state.status)

describe('usePagedList (C-M12)', () => {
  it('a reload during load-more drops the old query’s second page', async () => {
    const server = fakeServer()
    const { result } = renderHook(() => usePagedList<Row>('listTrash', { workspaceId: 'w', limit: 2 }), { wrapper: server.wrapper })
    ;(await server.next()).answer({ items: rows('a', 'b'), nextCursor: 'c2' })
    await waitFor(() => expect(ids(result.current.state)).toEqual(['a', 'b']))

    act(() => void result.current.loadMore())
    const page2 = await server.next()
    expect(page2.body['cursor']).toBe('c2')
    act(() => void result.current.reload())
    const fresh = await server.next()
    fresh.answer({ items: rows('b'), nextCursor: null })
    await waitFor(() => expect(ids(result.current.state)).toEqual(['b']))
    page2.answer({ items: rows('c', 'd'), nextCursor: null })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(ids(result.current.state)).toEqual(['b'])
  })

  it('never shows a row twice when pages overlap', async () => {
    const server = fakeServer()
    const { result } = renderHook(() => usePagedList<Row>('listSharedWithMe', { workspaceId: 'w', limit: 2 }), { wrapper: server.wrapper })
    ;(await server.next()).answer({ items: rows('a', 'b'), nextCursor: 'c2' })
    await waitFor(() => expect(ids(result.current.state)).toEqual(['a', 'b']))
    act(() => void result.current.loadMore())
    ;(await server.next()).answer({ items: rows('b', 'c'), nextCursor: null })
    await waitFor(() => expect(ids(result.current.state)).toEqual(['a', 'b', 'c']))
  })

  it('a newer query wins over a slower older one', async () => {
    const server = fakeServer()
    const { result, rerender } = renderHook(({ query }) => usePagedList<Row>('listFiles', { workspaceId: 'w', query }), { wrapper: server.wrapper, initialProps: { query: 'old' } })
    const old = await server.next()
    rerender({ query: 'new' })
    const fresh = await server.next()
    fresh.answer({ items: rows('n'), nextCursor: null })
    await waitFor(() => expect(ids(result.current.state)).toEqual(['n']))
    old.answer({ items: rows('o'), nextCursor: null })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(ids(result.current.state)).toEqual(['n'])
  })

  it('patches and removes rows in place', async () => {
    const server = fakeServer()
    const { result } = renderHook(() => usePagedList<Row & { n?: number }>('listTrash', { workspaceId: 'w' }), { wrapper: server.wrapper })
    ;(await server.next()).answer({ items: rows('a', 'b'), nextCursor: null })
    await waitFor(() => expect(result.current.state.status).toBe('ready'))
    act(() => result.current.patch('a', (row) => ({ ...row, n: 1 })))
    act(() => result.current.remove(new Set(['b'])))
    expect(result.current.state.status === 'ready' ? result.current.state.items : null).toEqual([{ id: 'a', n: 1 }])
  })
})
