// @vitest-environment jsdom
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { FileDetailPage } from './FileDetailPage'
import { allowErrorLogsMatching } from '#/test/logs'
import { renderApp } from './testApp'
import { UploadProvider, useUploads } from './UploadProvider'
import type { Put } from './upload'

let currentId = 'f1'

// jsdom has no WebGL: the lazily loaded viewer reports it and shows its fallback.
allowErrorLogsMatching(/THREE\.WebGLRenderer: .*Error creating WebGL context/)
vi.mock('@tanstack/react-router', async () => ({ ...(await import('./routerMock')).routerMock, useParams: () => ({ id: currentId }) }))
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']

const okPut: Put = async () => ({ status: 200, etag: '"abc"' })
const step = (name: string) => new File(['ISO-10303-21;\nHEADER;\nENDSEC;\n'], name)
const fileView = (id: string, name: string) => ({
  id, name, extension: 'step', size: 1, projectId: null, projectName: null, createdAt: 1, updatedAt: 1,
  starred: false, thumbnailAvailable: false, currentVersion: { number: 1, uploadedBy: null }, access: { people: 0, link: 'none' },
  can: { edit: true, comment: true, download: false, viewHistory: false, trash: false, share: false },
  model: { kind: 'none', bytes: null, derivative: null, maxConvertBytes: 52_428_800 },
})
const json = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { 'content-type': 'application/json' } })

describe('file page loads (C-M11)', () => {
  it('a slow answer for the previous file never replaces the file now in the URL', async () => {
    currentId = 'f1'
    let releaseA: (() => void) | null = null
    const Harness = () => {
      const [id, setId] = useState('f1')
      currentId = id
      return (
        <>
          <button type="button" onClick={() => setId('f5')}>
            open B
          </button>
          <FileDetailPage />
        </>
      )
    }
    const { user } = renderApp(<UploadProvider put={okPut}><Harness /></UploadProvider>, 'admin', (operation, body) => {
      if (operation !== 'getFile') return undefined
      if (body['fileId'] === 'f1') return new Promise<Response>((resolve) => (releaseA = () => resolve(json(fileView('f1', 'A_late.step')))))
      return json(fileView('f5', 'B_now.step'))
    })
    await waitFor(() => expect(releaseA).not.toBeNull())
    await user.click(screen.getByRole('button', { name: 'open B' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'B_now.step' })).toBeInTheDocument()
    releaseA!()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.getByRole('heading', { level: 1, name: 'B_now.step' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: 'A_late.step' })).toBeNull()
  })

  it('reloads for a new version of this file, not for an unrelated upload', async () => {
    currentId = 'f1'
    const Probe = () => {
      const uploads = useUploads()
      return (
        <>
          <button type="button" onClick={() => uploads.start([step('other.step')])}>upload other</button>
          <button type="button" onClick={() => uploads.start([step('Flanş_DN100_rev3.step')], 'f1')}>upload version</button>
        </>
      )
    }
    const { calls, user } = renderApp(<UploadProvider put={okPut}><Probe /><FileDetailPage /></UploadProvider>, 'admin')
    await screen.findByRole('heading', { level: 1, name: 'Flanş_DN100_rev3.step' })
    const reads = () => calls.filter((c) => c.operation === 'getFile').length
    const before = reads()
    await user.click(screen.getByRole('button', { name: 'upload other' }))
    await waitFor(() => expect(calls.some((c) => c.operation === 'completeUpload')).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(reads()).toBe(before)
    await user.click(screen.getByRole('button', { name: 'upload version' }))
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
  })
})
