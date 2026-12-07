/**
 * The only contract between the main thread and the parse Worker (docs/11 §1.2). Plain data, no three.js and no
 * `effect`: both sides import it. Geometry travels as typed arrays whose buffers are transferred, never copied.
 */

export type SourceFormat = 'step' | 'iges' | 'stl' | 'obj' | 'ply' | '3mf'

/**
 * Stable failure codes; each one has a text (`viewer.error.*`, docs/11 §8). `too_large` is the file size (over
 * `MAX_CONVERT_BYTES`); `too_complex` the node or triangle limit, or a 3MF that expands past its budget; `network` a
 * part of the viewer (the Worker chunk, the OCCT WASM) that could not be fetched.
 */
export type ErrorCode = 'empty' | 'unsupported' | 'too_large' | 'too_complex' | 'out_of_memory' | 'corrupt' | 'timeout' | 'network'

export const ERROR_CODES: ReadonlyArray<ErrorCode> = ['empty', 'unsupported', 'too_large', 'too_complex', 'out_of_memory', 'corrupt', 'timeout', 'network']

/**
 * Codes that describe the machine or the connection, not the file (V-F9): a weaker device runs out of memory or time
 * where a stronger one succeeds, and a chunk that did not load says nothing about the bytes. Never recorded as the
 * file's derivative failure, so the next device converts again.
 */
export const isFileFailure = (code: ErrorCode) => code !== 'network' && code !== 'timeout' && code !== 'out_of_memory'

export type Rgb = readonly [number, number, number]

/** A run of triangles `[first, first + count)` drawn with one colour (b-rep face colours, 3MF materials). */
export type FaceGroup = { readonly first: number; readonly count: number; readonly color: Rgb | null }

/** One triangle mesh. Positions in millimetres in the source's own axes; `index` null means unindexed triangles. */
export type MeshData = {
  readonly name: string
  /** Linear 0..1 RGB; null takes the default material. */
  readonly color: Rgb | null
  readonly position: Float32Array
  readonly normal: Float32Array | null
  readonly index: Uint32Array | null
  /** Per-vertex linear RGB (PLY, OBJ extension); null when absent. */
  readonly vertexColor: Float32Array | null
  /** Empty, or groups that together cover every triangle. */
  readonly groups: ReadonlyArray<FaceGroup>
}

/**
 * One node of the model tree. `path` is the child-index path from the root (`0`, `0.3`, `0.3.2`, docs/11 §1.3); the
 * root is `0`. A node carries at most one mesh; a mesh may be shared by several nodes (3MF components, instancing).
 */
export type TreeNode = {
  readonly name: string
  readonly path: string
  readonly mesh: number | null
  /** Column-major 4×4 local transform; null is identity. */
  readonly matrix: ReadonlyArray<number> | null
  readonly children: ReadonlyArray<TreeNode>
}

export type Bounds = { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] }

export type Stats = {
  readonly triangles: number
  readonly nodes: number
  /** Nodes that draw a mesh. */
  readonly parts: number
  readonly bbox: Bounds
  readonly ms: number
}

/** Source axes. STEP, IGES, STL, PLY and 3MF are Z-up by convention; OBJ is usually Y-up. */
export type UpAxis = 'z' | 'y'

export type ParsedModel = {
  readonly meshes: ReadonlyArray<MeshData>
  readonly tree: TreeNode
  readonly up: UpAxis
}

export type Stage = 'parse' | 'convert' | 'thumbnail' | 'derive'

type Source = {
  readonly id: number
  readonly format: SourceFormat
  readonly name: string
  readonly bytes: ArrayBuffer
  /** `Entitlements.maxConvertBytes` of the file's workspace; a larger STEP/IGES/3MF is `too_large` without being read. */
  readonly maxConvertBytes?: number
}

/**
 * `parse` draws the model (5a) and, with `derive`, also writes its GLB derivative before the geometry moves to the
 * main thread (the lazy path of docs/11 §2.5: show the model now, upload the GLB in the background). `derive` alone
 * (the upload path) never transfers geometry: GLB, thumbnail, tree and stats only.
 */
export type WorkerRequest =
  | ({ readonly kind: 'parse'; readonly thumbnail: boolean; readonly derive?: boolean } & Source)
  | ({ readonly kind: 'thumbnail' } & Source)
  | ({ readonly kind: 'derive' } & Source)

export type WorkerResponse =
  | { readonly kind: 'progress'; readonly id: number; readonly stage: Stage; readonly ratio: number | null }
  | { readonly kind: 'parsed'; readonly id: number; readonly model: ParsedModel; readonly stats: Stats; readonly thumbnail: Blob | null; readonly glb: ArrayBuffer | null }
  | { readonly kind: 'thumbnail'; readonly id: number; readonly blob: Blob }
  | { readonly kind: 'derived'; readonly id: number; readonly glb: ArrayBuffer | null; readonly thumbnail: Blob | null; readonly tree: TreeNode; readonly stats: Stats }
  | { readonly kind: 'failed'; readonly id: number; readonly code: ErrorCode }

/** Limits the viewer enforces on any model it builds (docs/11 §2.3 "Güven"). */
export const MAX_TRIANGLES = 20_000_000
export const MAX_NODES = 20_000

/**
 * Default of the largest STEP/IGES/3MF the browser converts (D22: about 50 MB). The real value is the workspace's
 * `Entitlements.maxConvertBytes`, which reaches the client in every file view (`model.maxConvertBytes`) and the
 * upload answer; this constant is only the fallback when a caller has none (tests, the Worker's own guard).
 */
export const MAX_CONVERT_BYTES = 50 * 1024 * 1024

/** The `converter` the derivative's meta records (docs/11 §2.2): which reader produced the triangles. */
export const converterOf = (format: SourceFormat) => (format === '3mf' ? 'vizcad-3mf 1' : 'occt-import-js 0.0.23')

/** STEP/IGES conversion gives up after five minutes (docs/11 §1.2; a 179 MB file returned empty after 11.7 min). */
export const PARSE_TIMEOUT_MS = 5 * 60 * 1000

export const isConvertFormat = (format: SourceFormat) => format === 'step' || format === 'iges' || format === '3mf'

export const formatOfExtension = (extension: string): SourceFormat | null => {
  switch (extension.toLowerCase()) {
    case 'step':
    case 'stp':
      return 'step'
    case 'iges':
    case 'igs':
      return 'iges'
    case 'stl':
      return 'stl'
    case 'obj':
      return 'obj'
    case 'ply':
      return 'ply'
    case '3mf':
      return '3mf'
    default:
      return null
  }
}

/** Buffers to transfer with a `parsed` answer: each one once, even when meshes share nothing. */
export const transferablesOf = (model: ParsedModel): ArrayBuffer[] => {
  const seen = new Set<ArrayBuffer>()
  for (const mesh of model.meshes)
    for (const array of [mesh.position, mesh.normal, mesh.index, mesh.vertexColor])
      if (array !== null && array.buffer instanceof ArrayBuffer) seen.add(array.buffer)
  return [...seen]
}

/** A failure the format code raises on purpose; anything else is classified by `classifyError`. */
export class ParseFailure extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message?: string) {
    super(message ?? code)
    this.code = code
    this.name = 'ParseFailure'
  }
}

/** Maps a thrown value to a code: memory exhaustion is `out_of_memory`, everything else unreadable input. */
export const classifyError = (error: unknown): ErrorCode => {
  if (error instanceof ParseFailure) return error.code
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  if (/out of memory|OOM|Array buffer allocation failed|Invalid array length|Cannot enlarge memory|memory\.grow/i.test(text)) return 'out_of_memory'
  return 'corrupt'
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Narrow check of an incoming message on either side; a malformed message is dropped. */
export const isWorkerResponse = (value: unknown): value is WorkerResponse =>
  isObject(value) && typeof value['id'] === 'number' && ['progress', 'parsed', 'thumbnail', 'derived', 'failed'].includes(String(value['kind']))

export const isWorkerRequest = (value: unknown): value is WorkerRequest =>
  isObject(value)
  && typeof value['id'] === 'number'
  && (value['kind'] === 'parse' || value['kind'] === 'thumbnail' || value['kind'] === 'derive')
  && typeof value['format'] === 'string'
  && value['bytes'] instanceof ArrayBuffer
