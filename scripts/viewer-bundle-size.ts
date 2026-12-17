/**
 * Sizes of the viewer's chunks after `pnpm build`, for reading (docs/11 §6). Usage: `pnpm size:viewer`.
 * The viewer chunk budget (brotli) is enforced by scripts/checkBundles.ts, which `pnpm build` runs.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

const dir = 'dist/client/assets'
const files = readdirSync(dir)
const kb = (bytes: number) => Math.round(bytes / 100) / 10
const measure = (name: string) => {
  const bytes = readFileSync(join(dir, name))
  return { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length, brotli: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length }
}
const pick = (pattern: RegExp) => files.filter((name) => pattern.test(name))

const rows: Array<[string, string]> = [
  // three's core is its own chunk since the tools (a lazy chunk) import it too; the viewer loads it at once.
  ['viewer chunk (three.js, scene, UI)', '^(Viewer\\.client|three\\.core)-.*\\.js$'],
  ['studio tools (lazy: section, measure, screenshot)', '^tools-.*\\.js$'],
  ['GLB loader (main thread, lazy: only for a GLB derivative)', '^loadGlb-.*\\.js$'],
  ['parse Worker (three.js, readers, thumbnail, GLB writer)', '^parse\\.worker-.*\\.js$'],
  ['pipeline (main thread, also used by uploads)', '^pipeline-.*\\.js$'],
  ['occt-import-js glue (Worker, STEP/IGES only)', '^occt-import-js-.*\\.js$'],
  ['occt-import-js.wasm (Worker, STEP/IGES only)', '^occt-import-js-.*\\.wasm$'],
]
for (const [label, pattern] of rows) {
  const matched = pick(new RegExp(pattern))
  if (matched.length === 0) {
    console.log(`${label}: not found (run pnpm build first)`)
    continue
  }
  const size = matched.map(measure).reduce((a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip, brotli: a.brotli + b.brotli }), { raw: 0, gzip: 0, brotli: 0 })
  console.log(`${label}: ${kb(size.raw)} KB raw / ${kb(size.gzip)} KB gzip / ${kb(size.brotli)} KB brotli`)
}
