// @vitest-environment jsdom
/** The studio tools chunk did not arrive: it is not kept as "no tools"; the next call loads it again. */
import { render, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { Group } from 'three'
import { describe, expect, it, vi } from 'vitest'
import '#/components/ui/test-utils'
import { UiProvider } from '#/components/ui/UiProvider'
import { I18nProvider } from '#/i18n'
import type { SceneHandle } from './scene/createScene'
import { EMPTY_VIEW } from './scene/studio'
import type { ToolsApi } from './tools/types'
import Viewer, { type ViewerApi, type ViewerRuntime } from './Viewer.client'
import type { ParsedModel, Stats } from './worker/protocol'

const stats: Stats = { triangles: 1, nodes: 1, parts: 1, bbox: { min: [0, 0, 0], max: [1, 1, 1] }, ms: 1 }
const parsed: ParsedModel = { meshes: [], tree: { name: 'x', path: '0', mesh: null, matrix: null, children: [] }, up: 'z' }

const fakeScene = (): SceneHandle => ({
  setModel: vi.fn(),
  dispose: vi.fn(),
  fit: vi.fn(),
  view: vi.fn(),
  setWireframe: vi.fn(),
  setEdges: vi.fn(),
  screenshot: vi.fn(async () => null),
  outline: () => null,
  setView: vi.fn(),
  focus: vi.fn(),
  sizeOf: () => null,
  objectAt: () => null,
  colorOf: () => null,
  thumbnail: vi.fn(async () => null),
  host: () => ({}) as ReturnType<SceneHandle['host']>,
  memory: () => ({ geometries: 0, textures: 0 }),
})

describe('Viewer tools chunk', () => {
  it('a failed load rejects and is not cached: the next call tries the chunk again', async () => {
    let fail = true
    const tools = { dispose: vi.fn() } as unknown as ToolsApi
    const runtime: Partial<ViewerRuntime> = {
      download: async () => ({ ok: true, bytes: new ArrayBuffer(8), contentType: 'application/octet-stream' }),
      parseInWorker: () => ({ result: Promise.resolve({ ok: true, model: parsed, stats, thumbnail: null, glb: null }), cancel: vi.fn() }),
      buildModel: () => new Group(),
      createScene: () => fakeScene(),
      loadTools: () => (fail ? Promise.reject(new TypeError('Failed to fetch dynamically imported module')) : Promise.resolve({ createTools: () => tools })),
    }
    const api = createRef<ViewerApi | null>()
    render(
      <I18nProvider initialLocale="en">
        <UiProvider>
          <Viewer
            name="Bracket.stl"
            extension="stl"
            size={1000}
            url="/api/files/f1/model"
            thumbnailUrl={null}
            start="auto"
            source="source"
            maxConvertBytes={1000}
            studio={{ view: EMPTY_VIEW, onOutline: vi.fn(), onPick: vi.fn(), api }}
            runtime={runtime}
          />
        </UiProvider>
      </I18nProvider>,
    )
    await waitFor(() => expect(api.current).not.toBeNull())
    await expect(api.current!.tools()).rejects.toThrow()
    fail = false
    await expect(api.current!.tools()).resolves.toBe(tools)
  })
})
