// @vitest-environment jsdom
import { BufferGeometry, Material, Mesh } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normaliseTree } from '../tree/tree'
import type { MeshData, ParsedModel, Stats } from '../worker/protocol'
import { buildModel } from './build'

// jsdom has no WebGL: a stub renderer records what the scene asks of it (docs/11 §6 dispose check).
const sizes = vi.hoisted(() => [] as Array<[number, number]>)
const renderers = vi.hoisted(() => [] as Array<{ render: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn>; forceContextLoss: ReturnType<typeof vi.fn>; lists: ReturnType<typeof vi.fn> }>)
vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>()
  class StubRenderer {
    autoClear = true
    info = { memory: { geometries: 0, textures: 0 } }
    render = vi.fn()
    dispose = vi.fn()
    forceContextLoss = vi.fn()
    renderLists = { dispose: vi.fn() }
    constructor() {
      renderers.push({ render: this.render, dispose: this.dispose, forceContextLoss: this.forceContextLoss, lists: this.renderLists.dispose })
    }
    setPixelRatio() {}
    setClearColor() {}
    setSize(width: number, height: number) {
      sizes.push([width, height])
    }
    clear() {}
  }
  return { ...three, WebGLRenderer: StubRenderer }
})
vi.mock('three/examples/jsm/helpers/ViewHelper.js', () => ({
  ViewHelper: class {
    location = { top: 0, right: 0 }
    setLabels() {}
    render() {}
    dispose() {}
  },
}))

const { CONTEXT_RESTORE_MS, createScene } = await import('./createScene')

const stats: Stats = { triangles: 2, nodes: 3, parts: 2, bbox: { min: [0, 0, 0], max: [1, 1, 1] }, ms: 1 }
const mesh = (name: string): MeshData => ({
  name, color: null, position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), normal: null, index: new Uint32Array([0, 1, 2, 0, 1, 3]), vertexColor: null, groups: [],
})
const model = (): ParsedModel => {
  const meshes = [mesh('A'), mesh('B')]
  return { meshes, tree: normaliseTree({ name: 'm', meshes: [0, 1, 1], children: [] }, meshes), up: 'z' }
}

/** Counts `dispose` events per geometry and material of a built model. */
const watchDisposal = (root: ReturnType<typeof buildModel>) => {
  const counts = new Map<BufferGeometry | Material, number>()
  root.traverse((object) => {
    const drawable = object as { geometry?: BufferGeometry; material?: Material | Material[] }
    for (const item of [drawable.geometry, ...[drawable.material].flat()])
      if (item && !counts.has(item)) {
        counts.set(item, 0)
        item.addEventListener('dispose', () => counts.set(item, (counts.get(item) ?? 0) + 1))
      }
  })
  return counts
}

let frames: FrameRequestCallback[] = []
const nextFrame = () => {
  const due = frames
  frames = []
  due.forEach((callback) => callback(0))
}

beforeEach(() => {
  renderers.length = 0
  sizes.length = 0
  frames = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = []
  })
  const disconnected = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect = disconnected
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('createScene', () => {
  it('frees every geometry and material once: on a model swap and on dispose; the canvas and context go too', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const scene = createScene(container, 'label')
    expect(container.querySelectorAll('canvas')).toHaveLength(1)

    const first = buildModel(model())
    const firstCounts = watchDisposal(first)
    scene.setModel(first, stats)
    // Two meshes, one shared by two nodes: two geometries, one material.
    expect(firstCounts.size).toBe(3)
    const second = buildModel(model())
    const secondCounts = watchDisposal(second)
    scene.setModel(second, stats)
    expect([...firstCounts.values()]).toEqual([1, 1, 1])
    expect([...secondCounts.values()]).toEqual([0, 0, 0])
    scene.setEdges(true)

    scene.dispose()
    scene.dispose()
    expect([...secondCounts.values()]).toEqual([1, 1, 1])
    const [renderer] = renderers
    expect(renderer!.dispose).toHaveBeenCalledTimes(1)
    expect(renderer!.forceContextLoss).toHaveBeenCalledTimes(1)
    expect(renderer!.lists).toHaveBeenCalledTimes(1)
    expect(container.querySelectorAll('canvas')).toHaveLength(0)
    expect(frames).toEqual([])
  })

  it('draws nothing while the context is lost and redraws when it comes back', () => {
    const container = document.createElement('div')
    const scene = createScene(container, 'label')
    const canvas = container.querySelector('canvas')!
    const renderer = renderers[0]!
    nextFrame()
    expect(renderer.render).toHaveBeenCalled()
    renderer.render.mockClear()

    const lost = new Event('webglcontextlost', { cancelable: true })
    canvas.dispatchEvent(lost)
    expect(lost.defaultPrevented).toBe(true)
    scene.fit()
    scene.setModel(buildModel(model()), stats)
    nextFrame()
    nextFrame()
    expect(renderer.render).not.toHaveBeenCalled()

    canvas.dispatchEvent(new Event('webglcontextrestored'))
    nextFrame()
    expect(renderer.render).toHaveBeenCalled()
    scene.dispose()
    // Listeners are gone with the scene.
    renderer.render.mockClear()
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    nextFrame()
    expect(renderer.render).not.toHaveBeenCalled()
  })

  it('a context that does not come back within CONTEXT_RESTORE_MS is reported once; a restored one is not (V-F11)', () => {
    vi.useFakeTimers()
    try {
      const onContextLost = vi.fn()
      const container = document.createElement('div')
      const scene = createScene(container, 'label', { onContextLost })
      const canvas = container.querySelector('canvas')!
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS - 1)
      canvas.dispatchEvent(new Event('webglcontextrestored'))
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS)
      expect(onContextLost).not.toHaveBeenCalled()

      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS)
      expect(onContextLost).toHaveBeenCalledTimes(1)

      // A loss right before dispose reports nothing after it.
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
      scene.dispose()
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS)
      expect(onContextLost).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the restore wait runs only while the page is visible; a late restore after the report is told too', () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    try {
      const onContextLost = vi.fn()
      const onContextRestored = vi.fn()
      const container = document.createElement('div')
      const scene = createScene(container, 'label', { onContextLost, onContextRestored })
      const canvas = container.querySelector('canvas')!
      // Lost in the background (a phone drops it there): nothing is reported while hidden, however long.
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS * 10)
      expect(onContextLost).not.toHaveBeenCalled()
      // Back in front: the wait starts over from there.
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS - 1)
      expect(onContextLost).not.toHaveBeenCalled()
      // Hidden again before it ran out: the wait stops, and starts over on the next return.
      visibility.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS)
      expect(onContextLost).not.toHaveBeenCalled()
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS)
      expect(onContextLost).toHaveBeenCalledTimes(1)
      // The browser gives it back after all: the viewer is told, once.
      canvas.dispatchEvent(new Event('webglcontextrestored'))
      expect(onContextRestored).toHaveBeenCalledTimes(1)
      // A restore that was never reported is not.
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
      canvas.dispatchEvent(new Event('webglcontextrestored'))
      expect(onContextRestored).toHaveBeenCalledTimes(1)
      scene.dispose()
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(CONTEXT_RESTORE_MS)
      expect(onContextLost).toHaveBeenCalledTimes(1)
    } finally {
      visibility.mockRestore()
      vi.useRealTimers()
    }
  })

  it('only a main-button click picks: a right or middle click never changes the selection', () => {
    const container = document.createElement('div')
    const onPick = vi.fn()
    const scene = createScene(container, 'label', { onPick })
    scene.setModel(buildModel(model()), stats)
    const canvas = container.querySelector('canvas')!
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect
    // The orbit controls capture the pointer, which jsdom lacks.
    canvas.setPointerCapture = () => {}
    canvas.releasePointerCapture = () => {}
    const click = (button: number) => {
      for (const type of ['pointerdown', 'pointerup']) {
        const event = new MouseEvent(type, { button, clientX: 50, clientY: 50 })
        Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 } })
        canvas.dispatchEvent(event)
      }
    }
    click(2)
    click(1)
    expect(onPick).not.toHaveBeenCalled()
    click(0)
    expect(onPick).toHaveBeenCalledTimes(1)
    scene.dispose()
  })

  it('focus measures a shown canvas, never a hidden one (0 × 0 would fit with a broken aspect)', () => {
    const container = document.createElement('div')
    const box = { width: 800, height: 400 }
    Object.defineProperty(container, 'clientWidth', { get: () => box.width })
    Object.defineProperty(container, 'clientHeight', { get: () => box.height })
    const scene = createScene(container, 'label')
    scene.setModel(buildModel(model()), stats)
    sizes.length = 0
    box.width = 0
    box.height = 0
    scene.focus('0')
    expect(sizes).toEqual([])
    box.width = 600
    box.height = 300
    scene.focus('0')
    expect(sizes).toEqual([[600, 300]])
    scene.dispose()
  })

  it('turns wireframe off on every material the studio swapped in, cached highlight clones too', () => {
    const scene = createScene(document.createElement('div'), 'label')
    const root = buildModel(model())
    scene.setModel(root, stats)
    const meshes: Mesh[] = []
    root.traverse((object) => {
      if (object instanceof Mesh) meshes.push(object)
    })
    const wire = () => meshes.map((m) => (m.material as Material & { wireframe: boolean }).wireframe)
    const selected = { selected: '0', isolated: null, hidden: new Set<string>(), looks: new Map() }
    const cleared = { ...selected, selected: null }
    scene.setWireframe(true)
    scene.setView(selected)
    expect(wire().every(Boolean)).toBe(true)
    scene.setWireframe(false)
    scene.setView(cleared)
    expect(wire().some(Boolean)).toBe(false)
    // The highlight clones made while wireframe was on come back without it.
    scene.setView(selected)
    expect(wire().some(Boolean)).toBe(false)
    scene.dispose()
  })
})
