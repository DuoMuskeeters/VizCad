import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppFailure, AppInput, AppOperation, AppOutput, AppResult } from './api'
import { useSession } from './session'

export type PagedListState<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly failure: AppFailure }
  | { readonly status: 'ready'; readonly items: readonly T[]; readonly nextCursor: string | null; readonly loadingMore: boolean }

type Page<T> = { readonly items: readonly T[]; readonly nextCursor: string | null }

/** The operations whose result is a page of rows with ids (and a `string | null` cursor in the body). */
export type PagedOperationOf<Api extends Record<string, { readonly input: unknown; readonly output: unknown }>> = {
  [K in keyof Api]: Api[K]['output'] extends Page<{ readonly id: string }>
    ? 'cursor' extends keyof Api[K]['input']
      ? string | null extends Api[K]['input']['cursor']
        ? Api[K]['input'] extends { readonly cursor?: string | null | undefined }
          ? K
          : never
        : never
      : never
    : never
}[keyof Api]
export type PagedOperation = PagedOperationOf<{ readonly [K in AppOperation]: { readonly input: AppInput<K>; readonly output: AppOutput<K> } }>
export type PagedItem<K extends PagedOperation> = AppOutput<K> extends Page<infer T extends { readonly id: string }> ? T : never

/**
 * Every paged `/api/app/*` list (files, trash, shared, activity) behaves the same (C-M12, A-F7): loaded on mount and
 * whenever `body` changes; a newer load (new body, reload, retry) wins over a slower older answer, including a load-more
 * of the older query; pages are appended without rows already shown; `Unauthenticated` ends the session.
 */
export const usePagedList = <K extends PagedOperation>(operation: K, body: AppInput<K>) => {
  const { call, expire } = useSession()
  const [state, setState] = useState<PagedListState<PagedItem<K>>>({ status: 'loading' })
  const generation = useRef(0)
  const key = JSON.stringify(body)

  const request = useCallback(
    (cursor: string | null): Promise<AppResult<Page<PagedItem<K>>>> => {
      // The body by value (`key`), so a new object with the same fields does not reload.
      const same: AppInput<K> & object = JSON.parse(key)
      // `PagedOperation` guarantees the page shape; TypeScript cannot follow it through the generic `K`.
      return call(operation, { ...same, ...(cursor === null ? {} : { cursor }) }) as Promise<AppResult<Page<PagedItem<K>>>>
    },
    [call, operation, key],
  )

  const load = useCallback(
    async (keepItems: boolean) => {
      const mine = ++generation.current
      if (!keepItems) setState({ status: 'loading' })
      const result = await request(null)
      if (mine !== generation.current) return
      if (result.ok) setState({ status: 'ready', items: result.data.items, nextCursor: result.data.nextCursor, loadingMore: false })
      else if (result.error === 'Unauthenticated') expire()
      else setState({ status: 'error', failure: result })
    },
    [request, expire],
  )

  useEffect(() => {
    void load(false)
  }, [load])

  const loadMore = useCallback(async () => {
    if (state.status !== 'ready' || state.nextCursor === null || state.loadingMore) return
    const mine = generation.current
    const cursor = state.nextCursor
    setState({ ...state, loadingMore: true })
    const result = await request(cursor)
    if (mine !== generation.current) return
    setState((current) => {
      if (current.status !== 'ready') return current
      if (!result.ok) return { ...current, loadingMore: false }
      const known = new Set(current.items.map((item) => item.id))
      return { status: 'ready', items: [...current.items, ...result.data.items.filter((item) => !known.has(item.id))], nextCursor: result.data.nextCursor, loadingMore: false }
    })
  }, [state, request])

  const patch = useCallback((id: string, change: (item: PagedItem<K>) => PagedItem<K>) => {
    setState((current) => (current.status === 'ready' ? { ...current, items: current.items.map((item) => (item.id === id ? change(item) : item)) } : current))
  }, [])

  const remove = useCallback((ids: ReadonlySet<string>) => {
    setState((current) => (current.status === 'ready' ? { ...current, items: current.items.filter((item) => !ids.has(item.id)) } : current))
  }, [])

  return { state, reload: () => load(true), retry: () => load(false), loadMore, patch, remove }
}
