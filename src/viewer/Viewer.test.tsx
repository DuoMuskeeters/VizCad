// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Group } from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '#/components/ui/test-utils'
import { UiProvider } from '#/components/ui/UiProvider'
import { I18nProvider } from '#/i18n'
import { GLB_CONTENT_TYPE, type DownloadOutcome, type ParseOutcome } from './pipeline'
import { WebGlUnavailable, type SceneHandle, type SceneOptions } from './scene/createScene'
import Viewer, { type ViewerRuntime } from './Viewer.client'
import { ParseFailure, type ParsedModel, type Stats } from './worker/protocol'

const stats: Stats = { triangles: 12, nodes: 1, parts: 1, bbox: { min: [0, 0, 0], max: [1, 1, 1] }, ms: 1 }
const model: ParsedModel = { meshes: [], tree: { name: 'x', path: '0', mesh: null, matrix: null, children: [] }, up: 'z' }

const wrap = (ui: ReactNode) => (
  <I18nProvider initialLocale="en">
    <UiProvider>{ui}</UiProvider>
  </I18nProvider>
)

const props = {
  name: 'Bracket.stl', extension: 'stl', size: 1000, url: '/api/files/f1/model', thumbnailUrl: null, start: 'auto', source: 'source', maxConvertBytes: 50 * 1024 * 1024,
} as const

type Harness = {
  readonly runtime: Partial<ViewerRuntime>
  readonly downloads: Array<string>
  readonly parses: Array<{ readonly name: string; readonly derive: boolean | undefined; readonly maxConvertBytes: number | undefined }>
  readonly scenes: Array<SceneOptions>
  readonly modelsShown: Array<unknown>
  readonly disposed: () => number
  createFails: boolean
  onDownload: (url: string, signal: AbortSignal, onProgress: (ratio: number | null) => void) => Promise<DownloadOutcome>
  onParse: () => { readonly result: Promise<ParseOutcome>; readonly cancel: () => void }
  onLoadGlb: (bytes: ArrayBuffer) => Promise<{ root: Group; stats: Stats }>
  onBuildModel: (parsed: ParsedModel) => Group
}

const createHarness = (): Harness => {
  const downloads: Array<string> = []
  const parses: Array<{ readonly name: string; readonly derive: boolean | undefined; readonly maxConvertBytes: number | undefined }> = []
  const scenes: Array<SceneOptions> = []
  const modelsShown: Array<unknown> = []
  let disposeCount = 0
  const glbRoot = new Group()
  glbRoot.name = 'glb'

  const harness: Harness = {
    downloads,
    parses,
    scenes,
    modelsShown,
    disposed: () => disposeCount,
    createFails: false,
    onDownload: async () => ({ ok: true, bytes: new ArrayBuffer(8), contentType: 'application/octet-stream' }),
    onParse: () => ({ result: Promise.resolve({ ok: true, model, stats, thumbnail: null, glb: null }), cancel: vi.fn() }),
    onLoadGlb: async () => ({ root: glbRoot, stats }),
    onBuildModel: () => new Group(),
    runtime: {
      download: (url, signal, onProgress) => {
        downloads.push(url)
        return harness.onDownload(url, signal, onProgress)
      },
      parseInWorker: (input) => {
        parses.push({ name: input.name, derive: input.derive, maxConvertBytes: input.maxConvertBytes })
        return harness.onParse()
      },
      buildModel: (parsed) => harness.onBuildModel(parsed),
      loadGlbModule: async () => ({ loadGlb: (bytes) => harness.onLoadGlb(bytes) }),
      createScene: (_host, _label, options = {}) => {
        // A new context may be refused, like the first one on a browser without WebGL.
        if (harness.createFails) throw new WebGlUnavailable()
        scenes.push(options)
        const handle: SceneHandle = {
          setModel: (root) => {
            modelsShown.push(root)
          },
          dispose: () => {
            disposeCount += 1
          },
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
        }
        return handle
      },
    },
  }
  return harness
}

let h: Harness

beforeEach(() => {
  h = createHarness()
})

describe('Viewer', () => {
  it('opens the model once; a rename does not reload it, a new URL does', async () => {
    const view = render(wrap(<Viewer {...props} runtime={h.runtime} />))
    expect(await screen.findByText('12 triangles · 1 part')).toBeInTheDocument()
    expect(h.downloads).toEqual(['/api/files/f1/model'])
    expect(h.parses[0]?.name).toBe('Bracket.stl')
    view.rerender(wrap(<Viewer {...props} name="Bracket rev2.stl" runtime={h.runtime} />))
    await act(async () => {})
    expect(h.downloads).toEqual(['/api/files/f1/model'])
    expect(h.modelsShown).toHaveLength(1)
    view.rerender(wrap(<Viewer {...props} name="Bracket rev2.stl" url="/api/files/f2/model" runtime={h.runtime} />))
    await waitFor(() => expect(h.downloads).toEqual(['/api/files/f1/model', '/api/files/f2/model']))
    expect(h.parses.at(-1)?.name).toBe('Bracket rev2.stl')
  })

  it('refuses STEP/IGES/3MF over the conversion limit before downloading; STL of that size still opens', async () => {
    render(wrap(<Viewer {...props} name="Big.step" extension="step" size={60 * 1024 * 1024} runtime={h.runtime} />))
    expect(await screen.findByText('This file is too large to open in the browser (over 50 MB).', { selector: 'p:not([role=status])' })).toBeInTheDocument()
    expect(h.downloads).toEqual([])
    render(wrap(<Viewer {...props} size={60 * 1024 * 1024} runtime={h.runtime} />))
    await waitFor(() => expect(h.downloads).toEqual(['/api/files/f1/model']))
  })

  it('a main-thread failure after a good parse is an error state, not a stuck loader', async () => {
    h.onBuildModel = () => {
      throw new RangeError('Array buffer allocation failed')
    }
    render(wrap(<Viewer {...props} runtime={h.runtime} />))
    expect(await screen.findByText(/could not be opened on this device/, { selector: 'p:not([role=status])' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('a Worker that did not load offers a retry', async () => {
    let attempt = 0
    h.onParse = () =>
      attempt++ === 0
        ? { result: Promise.resolve({ ok: false, code: 'network' }), cancel: vi.fn() }
        : { result: Promise.resolve({ ok: true, model, stats, thumbnail: null, glb: null }), cancel: vi.fn() }
    render(wrap(<Viewer {...props} runtime={h.runtime} />))
    const retry = await screen.findByRole('button', { name: 'Try again' })
    await act(async () => retry.click())
    expect(await screen.findByText('12 triangles · 1 part')).toBeInTheDocument()
    expect(h.downloads).toHaveLength(2)
  })

  it('the live region announces the stage, not every percent', async () => {
    let progress: (ratio: number | null) => void = () => {}
    let finish: (value: DownloadOutcome) => void = () => {}
    h.onDownload = (_url, _signal, onProgress) => {
      progress = onProgress
      return new Promise((resolve) => (finish = resolve))
    }
    render(wrap(<Viewer {...props} runtime={h.runtime} />))
    const live = screen.getByRole('status')
    await waitFor(() => expect(h.downloads).toHaveLength(1))
    act(() => progress(0.1))
    expect(screen.getByText('Downloading · 10%')).toBeInTheDocument()
    expect(live).toHaveTextContent(/^Downloading$/)
    act(() => progress(0.57))
    expect(screen.getByText('Downloading · 57%')).toBeInTheDocument()
    expect(live).toHaveTextContent(/^Downloading$/)
    await act(async () => finish({ ok: true, bytes: new ArrayBuffer(8), contentType: 'application/octet-stream' }))
    await waitFor(() => expect(live).toHaveTextContent(''))
    expect(screen.getAllByRole('status')).toHaveLength(1)
  })

  it('a GLB derivative opens through GLTFLoader on the main thread: no Worker, no conversion', async () => {
    h.onDownload = async () => ({ ok: true, bytes: new ArrayBuffer(16), contentType: GLB_CONTENT_TYPE })
    const onDerivative = vi.fn()
    render(wrap(<Viewer {...props} name="Pump.step" extension="step" size={80 * 1024 * 1024} source="derivative" onDerivative={onDerivative} runtime={h.runtime} />))
    expect(await screen.findByText('12 triangles · 1 part')).toBeInTheDocument()
    expect(h.parses).toEqual([])
    expect(onDerivative).not.toHaveBeenCalled()
    expect(h.modelsShown).toEqual([expect.objectContaining({ name: 'glb' })])
  })

  it('a broken GLB is an error state', async () => {
    h.onDownload = async () => ({ ok: true, bytes: new ArrayBuffer(16), contentType: GLB_CONTENT_TYPE })
    h.onLoadGlb = async () => {
      throw new ParseFailure('too_complex')
    }
    render(wrap(<Viewer {...props} source="derivative" runtime={h.runtime} />))
    expect(await screen.findByText(/too many parts or triangles/, { selector: 'p:not([role=status])' })).toBeInTheDocument()
  })

  it('lazy path: a STEP source is converted with derive, shown, then its GLB is handed over', async () => {
    const glb = new ArrayBuffer(4)
    h.onParse = () => ({ result: Promise.resolve({ ok: true, model, stats, thumbnail: null, glb }), cancel: vi.fn() })
    const onDerivative = vi.fn()
    const onConvertFailed = vi.fn()
    render(wrap(<Viewer {...props} name="Pump.step" extension="step" onDerivative={onDerivative} onConvertFailed={onConvertFailed} runtime={h.runtime} />))
    await waitFor(() => expect(onDerivative).toHaveBeenCalledWith(glb, stats))
    expect(h.parses).toEqual([{ name: 'Pump.step', derive: true, maxConvertBytes: 50 * 1024 * 1024 }])
    expect(screen.getByText('12 triangles · 1 part')).toBeInTheDocument()
    expect(onConvertFailed).not.toHaveBeenCalled()
  })

  it('without a store for it (no edit, or STL), nothing is derived', async () => {
    const first = render(wrap(<Viewer {...props} name="Pump.step" extension="step" runtime={h.runtime} />))
    await screen.findByText('12 triangles · 1 part')
    expect(h.parses.at(-1)?.derive).toBe(false)
    first.unmount()
    render(wrap(<Viewer {...props} onDerivative={vi.fn()} runtime={h.runtime} />))
    await waitFor(() => expect(h.parses).toHaveLength(2))
    expect(h.parses.at(-1)?.derive).toBe(false)
  })

  it('reports conversion failures that are the file’s: the code, too_large before any download; never network or the device', async () => {
    const onConvertFailed = vi.fn()
    h.onParse = () => ({ result: Promise.resolve({ ok: false, code: 'corrupt' }), cancel: vi.fn() })
    const first = render(wrap(<Viewer {...props} extension="step" onDerivative={vi.fn()} onConvertFailed={onConvertFailed} runtime={h.runtime} />))
    await waitFor(() => expect(onConvertFailed).toHaveBeenCalledWith('corrupt'))
    first.unmount()
    h.onParse = () => ({ result: Promise.resolve({ ok: false, code: 'network' }), cancel: vi.fn() })
    const second = render(wrap(<Viewer {...props} extension="step" onDerivative={vi.fn()} onConvertFailed={onConvertFailed} runtime={h.runtime} />))
    await screen.findByRole('button', { name: 'Try again' })
    expect(onConvertFailed).toHaveBeenCalledTimes(1)
    second.unmount()
    // This device's limits (V-F9): shown with a retry, never recorded as the file's failure.
    for (const code of ['timeout', 'out_of_memory'] as const) {
      h.onParse = () => ({ result: Promise.resolve({ ok: false, code }), cancel: vi.fn() })
      const view = render(wrap(<Viewer {...props} extension="step" onDerivative={vi.fn()} onConvertFailed={onConvertFailed} runtime={h.runtime} />))
      await screen.findByRole('button', { name: 'Try again' })
      expect(onConvertFailed, code).toHaveBeenCalledTimes(1)
      view.unmount()
    }
    render(wrap(<Viewer {...props} extension="3mf" size={2000} maxConvertBytes={1000} onDerivative={vi.fn()} onConvertFailed={onConvertFailed} runtime={h.runtime} />))
    expect(await screen.findByText('This file is too large to open in the browser (over 0 MB).', { selector: 'p:not([role=status])' })).toBeInTheDocument()
    expect(onConvertFailed).toHaveBeenLastCalledWith('too_large')
  })

  it('a derivative that failed before is shown without converting again; an edit user may retry', async () => {
    const onDerivative = vi.fn()
    render(wrap(<Viewer {...props} extension="step" start={{ failed: 'corrupt' }} retryAlways onDerivative={onDerivative} runtime={h.runtime} />))
    expect(screen.getByText('The file could not be read. It may be damaged.', { selector: 'p:not([role=status])' })).toBeInTheDocument()
    expect(h.downloads).toEqual([])
    await act(async () => screen.getByRole('button', { name: 'Try again' }).click())
    await waitFor(() => expect(h.parses).toHaveLength(1))
    expect(h.parses[0]?.derive).toBe(true)
  })

  it('a reload that finds the GLB stored (source → derivative) does not restart the open model', async () => {
    const view = render(wrap(<Viewer {...props} name="Pump.step" extension="step" onDerivative={vi.fn()} runtime={h.runtime} />))
    await screen.findByText('12 triangles · 1 part')
    view.rerender(wrap(<Viewer {...props} name="Pump.step" extension="step" source="derivative" modelBytes={6_200_000} rebuildUrl="/api/files/f1/content" runtime={h.runtime} />))
    await act(async () => {})
    expect(h.downloads).toHaveLength(1)
    expect(h.modelsShown).toHaveLength(1)
    expect(h.disposed()).toBe(0)
  })

  it('an editor can rebuild a GLB that does not load: the source is read from rebuildUrl, converted and stored again', async () => {
    let step = 0
    h.onDownload = async () =>
      step++ === 0
        ? { ok: true, bytes: new ArrayBuffer(16), contentType: GLB_CONTENT_TYPE }
        : { ok: true, bytes: new ArrayBuffer(8), contentType: 'application/octet-stream' }
    h.onLoadGlb = async () => {
      throw new ParseFailure('corrupt')
    }
    const glb = new ArrayBuffer(4)
    h.onParse = () => ({ result: Promise.resolve({ ok: true, model, stats, thumbnail: null, glb }), cancel: vi.fn() })
    const onDerivative = vi.fn()
    render(wrap(<Viewer {...props} name="Pump.step" extension="step" source="derivative" rebuildUrl="/api/files/f1/content" onDerivative={onDerivative} runtime={h.runtime} />))
    const rebuild = await screen.findByRole('button', { name: 'Rebuild 3D copy' })
    await act(async () => rebuild.click())
    await waitFor(() => expect(onDerivative).toHaveBeenCalledWith(glb, stats))
    expect(h.downloads.at(-1)).toBe('/api/files/f1/content')
    expect(h.parses.at(-1)?.derive).toBe(true)
  })

  it('after a rebuild is on screen, a later reload loads the stored model; a failed rebuild retries the rebuild', async () => {
    let step = 0
    h.onDownload = async () => {
      const n = step++
      if (n === 0) return { ok: true, bytes: new ArrayBuffer(16), contentType: GLB_CONTENT_TYPE }
      if (n === 1) return { ok: false, canceled: false }
      return { ok: true, bytes: new ArrayBuffer(8), contentType: 'application/octet-stream' }
    }
    h.onLoadGlb = async () => {
      throw new ParseFailure('corrupt')
    }
    render(wrap(<Viewer {...props} name="Pump.step" extension="step" source="derivative" rebuildUrl="/api/files/f1/content" onDerivative={vi.fn()} runtime={h.runtime} />))
    const rebuild = await screen.findByRole('button', { name: 'Rebuild 3D copy' })
    await act(async () => rebuild.click())
    const retry = await screen.findByRole('button', { name: 'Try again' })
    await act(async () => retry.click())
    await waitFor(() => expect(h.modelsShown).toHaveLength(1))
    expect(h.downloads).toEqual(['/api/files/f1/model', '/api/files/f1/content', '/api/files/f1/content'])

    await act(async () => h.scenes[0]!.onContextLost!())
    await act(async () => screen.getByRole('button', { name: 'Reload view' }).click())
    await waitFor(() => expect(h.modelsShown).toHaveLength(2))
    expect(h.downloads.at(-1)).toBe('/api/files/f1/model')
  })

  it('no rebuild without rebuildUrl, and none for a GLB that only failed to download', async () => {
    h.onDownload = async () => ({ ok: true, bytes: new ArrayBuffer(16), contentType: GLB_CONTENT_TYPE })
    h.onLoadGlb = async () => {
      throw new ParseFailure('corrupt')
    }
    const first = render(wrap(<Viewer {...props} extension="step" source="derivative" runtime={h.runtime} />))
    await screen.findByText('The file could not be read. It may be damaged.', { selector: 'p:not([role=status])' })
    expect(screen.queryByRole('button', { name: 'Rebuild 3D copy' })).not.toBeInTheDocument()
    first.unmount()
    h.onDownload = async () => ({ ok: false, canceled: false })
    render(wrap(<Viewer {...props} extension="step" source="derivative" rebuildUrl="/api/files/f1/content" onDerivative={vi.fn()} runtime={h.runtime} />))
    await screen.findByRole('button', { name: 'Try again' })
    expect(screen.queryByRole('button', { name: 'Rebuild 3D copy' })).not.toBeInTheDocument()
  })

  it('a GPU context that does not come back shows a message and “Reload view”: a new scene, the model again (V-F11)', async () => {
    render(wrap(<Viewer {...props} runtime={h.runtime} />))
    await screen.findByText('12 triangles · 1 part')
    await act(async () => h.scenes[0]!.onContextLost!())
    expect(screen.getByText('The 3D view stopped because the graphics memory was reset.', { selector: 'p:not([role=status])' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    await act(async () => screen.getByRole('button', { name: 'Reload view' }).click())
    await waitFor(() => expect(h.modelsShown).toHaveLength(2))
    expect(h.scenes).toHaveLength(2)
    expect(h.disposed()).toBe(1)
    expect(h.downloads).toHaveLength(2)
  })

  it('a context given back after the message clears it: the open model stays, nothing loads again', async () => {
    render(wrap(<Viewer {...props} runtime={h.runtime} />))
    await screen.findByText('12 triangles · 1 part')
    await act(async () => h.scenes[0]!.onContextLost!())
    expect(screen.getByRole('button', { name: 'Reload view' })).toBeInTheDocument()
    await act(async () => h.scenes[0]!.onContextRestored!())
    expect(screen.queryByRole('button', { name: 'Reload view' })).not.toBeInTheDocument()
    expect(screen.queryByText('The 3D view stopped because the graphics memory was reset.', { selector: 'p:not([role=status])' })).not.toBeInTheDocument()
    expect(h.downloads).toHaveLength(1)
    expect(h.modelsShown).toHaveLength(1)
    expect(h.scenes).toHaveLength(1)
  })

  it('a quiet new scene that the browser refuses is not “no 3D support”: Open tries a new scene again', async () => {
    render(wrap(<Viewer {...props} start="tap" source="derivative" modelBytes={6_200_000} runtime={h.runtime} />))
    h.createFails = true
    await act(async () => h.scenes[0]!.onContextLost!())
    expect(screen.queryByText('Your browser does not support 3D viewing.', { selector: 'p:not([role=status])' })).not.toBeInTheDocument()
    h.createFails = false
    await act(async () => screen.getByRole('button', { name: 'Open 3D · 6.2 MB' }).click())
    await screen.findByText('12 triangles · 1 part')
    expect(h.scenes).toHaveLength(2)
  })

  it('a lost context over a stored error keeps that error and only builds a new scene: no Reload, no load', async () => {
    render(wrap(<Viewer {...props} name="Pump.step" extension="step" start={{ failed: 'corrupt' }} runtime={h.runtime} />))
    const text = 'The file could not be read. It may be damaged.'
    expect(screen.getByText(text, { selector: 'p:not([role=status])' })).toBeInTheDocument()
    await act(async () => h.scenes[0]!.onContextLost!())
    expect(screen.getByText(text, { selector: 'p:not([role=status])' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reload view' })).not.toBeInTheDocument()
    expect(h.scenes).toHaveLength(2)
    expect(h.downloads).toEqual([])
  })

  it('a lost context during a load stops the running job before saying so', async () => {
    const cancel = vi.fn()
    h.onParse = () => ({ result: new Promise(() => {}), cancel })
    render(wrap(<Viewer {...props} runtime={h.runtime} />))
    await waitFor(() => expect(h.parses).toHaveLength(1))
    await act(async () => h.scenes[0]!.onContextLost!())
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Reload view' })).toBeInTheDocument()
  })

  it('a conversion this device could not finish (timeout, out of memory) is told to the page, apart from the file’s failures', async () => {
    const onDeviceFailed = vi.fn()
    const onConvertFailed = vi.fn()
    h.onParse = () => ({ result: Promise.resolve({ ok: false, code: 'timeout' }), cancel: vi.fn() })
    render(wrap(<Viewer {...props} extension="step" onDerivative={vi.fn()} onConvertFailed={onConvertFailed} onDeviceFailed={onDeviceFailed} runtime={h.runtime} />))
    await screen.findByRole('button', { name: 'Try again' })
    expect(onDeviceFailed).toHaveBeenCalledWith('timeout')
    expect(onConvertFailed).not.toHaveBeenCalled()
  })

  it('a lost context before anything is shown only builds a new scene: no message, no download', async () => {
    render(wrap(<Viewer {...props} start="tap" source="derivative" modelBytes={6_200_000} runtime={h.runtime} />))
    await act(async () => h.scenes[0]!.onContextLost!())
    expect(h.scenes).toHaveLength(2)
    expect(h.downloads).toEqual([])
    expect(screen.getByRole('button', { name: 'Open 3D · 6.2 MB' })).toBeInTheDocument()
  })

  it('mobile shared page: nothing downloads until “Open 3D · size” is pressed', async () => {
    render(wrap(<Viewer {...props} start="tap" source="derivative" modelBytes={6_200_000} runtime={h.runtime} />))
    const open = screen.getByRole('button', { name: 'Open 3D · 6.2 MB' })
    expect(h.downloads).toEqual([])
    await act(async () => open.click())
    await waitFor(() => expect(h.downloads).toHaveLength(1))
  })
})
