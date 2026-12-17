// @vitest-environment jsdom
/** While this tab's upload queue converts the file, the page shows Preparing and starts no second conversion. */
import { act, screen, waitFor } from '@testing-library/react'
import { useEffect, useState, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ViewerProps } from '#/viewer/Viewer.client'
import { FileDetailPage } from './FileDetailPage'
import { renderApp } from './testApp'
import { UploadsContext, type Uploads } from './UploadProvider'

vi.mock('@tanstack/react-router', async () => (await import('./routerMock')).routerMock)

const seen = vi.hoisted(() => ({ props: [] as ViewerProps[] }))
vi.mock('#/viewer/Viewer.client', () => ({
  default: (props: ViewerProps) => {
    seen.props.push(props)
    return <section aria-label="3D view" />
  },
}))

// The upload queue, driven through its real React context seam: only `preparing` and `finishedFor` change here.
const uploads = { preparing: new Set<string>(), finishedFor: new Map<string, number>(), rerender: () => {} }
const FakeUploads = ({ children }: { children: ReactNode }) => {
  const [, bump] = useState(0)
  useEffect(() => {
    uploads.rerender = () => bump((n) => n + 1)
  }, [])
  const value: Uploads = {
    items: [],
    allowed: true,
    pick: () => {},
    start: () => {},
    setProject: () => {},
    finished: 0,
    finishedFor: uploads.finishedFor,
    preparing: uploads.preparing,
    cancel: () => {},
    retry: () => {},
    dismiss: () => {},
  }
  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>
}

const file = (model: Record<string, unknown>) => ({
  id: 'f1', name: 'Pump.step', extension: 'step', size: 12_400_000, projectId: null, projectName: null, createdAt: 1, updatedAt: 1,
  starred: false, thumbnailAvailable: false, currentVersion: { number: 2, uploadedBy: null }, access: { people: 0, link: 'none' },
  can: { comment: true, viewHistory: true, trash: false, share: false, edit: true, download: true }, model,
})
const answer = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { 'content-type': 'application/json' } })
const source = { kind: 'source', bytes: 12_400_000, derivative: null, maxConvertBytes: 52_428_800 }
const glb = { kind: 'derivative', bytes: 3_000_000, derivative: { state: 'ready', code: null, parts: 4 }, maxConvertBytes: 52_428_800 }

beforeEach(() => {
  seen.props = []
  uploads.preparing = new Set(['f1'])
  uploads.finishedFor = new Map()
})

describe('file page while the upload queue prepares the file', () => {
  it('shows Preparing instead of a viewer that would convert it again, then opens the stored GLB', async () => {
    let model: Record<string, unknown> = source
    let reads = 0
    renderApp(<FakeUploads><FileDetailPage /></FakeUploads>, 'admin', (op) => (op === 'getFile' ? (reads++, answer(file(model))) : undefined))
    expect(await screen.findByText('Preparing')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '3D view' })).not.toBeInTheDocument()
    expect(seen.props).toEqual([])
    const before = reads
    // The job stored the GLB and ended: the page reads the file again and opens it.
    model = glb
    uploads.preparing = new Set()
    await act(async () => uploads.rerender())
    await screen.findByRole('region', { name: '3D view' })
    expect(reads).toBeGreaterThan(before)
    await waitFor(() => expect(seen.props.at(-1)).toMatchObject({ source: 'derivative' }))
    expect(seen.props.every((p) => p.source === 'derivative')).toBe(true)
  })

  it('a recorded failure: Preparing stays until the reload answers, and the viewer opens on the failure without converting', async () => {
    let model: Record<string, unknown> = source
    let release: (() => void) | null = null
    renderApp(<FakeUploads><FileDetailPage /></FakeUploads>, 'admin', (op) => {
      if (op !== 'getFile') return undefined
      const data = file(model)
      return model === source ? answer(data) : new Promise<Response>((resolve) => (release = () => resolve(answer(data))))
    })
    expect(await screen.findByText('Preparing')).toBeInTheDocument()
    // The job timed out and recorded it; the read that follows has not answered yet.
    model = { ...source, derivative: { state: 'failed', code: 'timeout', parts: null } }
    uploads.preparing = new Set()
    await act(async () => uploads.rerender())
    await waitFor(() => expect(release).not.toBeNull())
    expect(screen.getByText('Preparing')).toBeInTheDocument()
    expect(seen.props).toEqual([])
    await act(async () => release?.())
    await screen.findByRole('region', { name: '3D view' })
    expect(seen.props.length).toBeGreaterThan(0)
    expect(seen.props.every((p) => typeof p.start === 'object' && p.start.failed === 'timeout')).toBe(true)
  })

  it('the job ends and the version counts as finished in one render: Preparing waits for the read that is applied', async () => {
    let model: Record<string, unknown> = source
    const pending: Array<() => void> = []
    renderApp(<FakeUploads><FileDetailPage /></FakeUploads>, 'admin', (op) => {
      if (op !== 'getFile') return undefined
      if (model === source) return answer(file(source))
      const data = file(model)
      return new Promise<Response>((resolve) => pending.push(() => resolve(answer(data))))
    })
    expect(await screen.findByText('Preparing')).toBeInTheDocument()
    // The GLB was stored: the job ends and the file counts as finished at once, so two reads start.
    model = glb
    uploads.preparing = new Set()
    uploads.finishedFor = new Map([['f1', 1]])
    await act(async () => uploads.rerender())
    await waitFor(() => expect(pending.length).toBe(2))
    // The older read answers first; it is superseded, so it must not release Preparing.
    await act(async () => pending[0]?.())
    expect(screen.getByText('Preparing')).toBeInTheDocument()
    expect(seen.props).toEqual([])
    await act(async () => pending[1]?.())
    await screen.findByRole('region', { name: '3D view' })
    expect(seen.props.every((p) => p.source === 'derivative')).toBe(true)
  })

  it('another file being prepared does not hold this one', async () => {
    uploads.preparing = new Set(['f2'])
    renderApp(<FakeUploads><FileDetailPage /></FakeUploads>, 'admin', (op) => (op === 'getFile' ? answer(file(source)) : undefined))
    await screen.findByRole('region', { name: '3D view' })
    expect(seen.props.at(-1)).toMatchObject({ source: 'source' })
  })
})
