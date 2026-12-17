/**
 * Size budgets of a build, run by `pnpm build` after the marketing JS check (docs/reviews/2026-12-07/review-4 V-F3,
 * V-F4, V-F5). Usage: `pnpm size:bundles` (node scripts/checkBundles.ts [--verbose] [--dist=dist]). Exit code 1 when a
 * budget is broken, or when a measurement finds nothing (the build format changed: a false pass).
 *
 * - Viewer graph (brotli, the bytes on the wire): static import closure of `Viewer.client-*`, minus chunks already in
 *   the root client entry graph (automatically covers `three.core` and shared viewer deps even if Rollup renames them).
 *   docs/11 §6 set 160 KB gzip for the core chunks; brotli since 2026-12-17 to match the marketing check.
 * - Worker bundle (gzip): every `.js`/`.wasm` under `dist/server`, the code Wrangler uploads. The Free plan refuses an
 *   upload over 3 MB gzip, so the ceiling keeps a warning margin well below it.
 * - Server entry graph (gzip): what `dist/server/index.js` evaluates on every isolate start through static imports,
 *   the edge-cache hit path included (V-F3). Dynamic `import()` chunks load later or never.
 * - Client entry graph (brotli): the root route's scripts and preloads closed over static imports, loaded by every page.
 *
 * Budgets sit a little above the 2026-12-17 measurement. Lower one whenever the bundle shrinks; raise one only with
 * the reason in the commit message.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { routeAssets } from './checkMarketingJs.ts'

export const BUDGETS_KB = {
  viewerBrotli: 215,
  workerGzip: 1700,
  serverEntryGzip: 225,
  clientEntryBrotli: 115,
} as const
/** Anything smaller means the script measured the wrong files. */
const FLOORS_KB = { viewer: 100, worker: 500, serverEntry: 20, clientEntry: 40 } as const

const brotli = (bytes: Buffer) => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length
const gzip = (bytes: Buffer) => gzipSync(bytes, { level: 9 }).length
const kb = (bytes: number) => Math.round(bytes / 100) / 10

/** Relative static imports of an ES chunk (`import … from "./a.js"`, `import "../a.js"`, `export … from`), not `import()`. */
export const relativeStaticImports = (code: string): ReadonlyArray<string> => {
  const found = new Set<string>()
  for (const match of code.matchAll(/(?:\bimport|\bexport)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["'](\.\.?\/[^"']+\.js)["']/g)) {
    const name = match[1]
    if (name !== undefined) found.add(name)
  }
  return [...found]
}

/** Files reached from `start` through static imports (absolute paths), resolved against each importer's directory. */
export const staticClosure = (start: ReadonlyArray<string>, read: (path: string) => string): ReadonlyArray<string> => {
  const seen = new Set<string>()
  const queue = [...start]
  while (queue.length > 0) {
    const path = queue.shift()
    if (path === undefined || seen.has(path)) continue
    seen.add(path)
    for (const specifier of relativeStaticImports(read(path))) queue.push(join(dirname(path), specifier))
  }
  return [...seen]
}

const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export const filesUnder = (
  dir: string,
  pattern: RegExp,
  fsOps: { readonly exists: (path: string) => boolean; readonly readdir: (path: string) => ReadonlyArray<string>; readonly isDir: (path: string) => boolean } = {
    exists: existsSync,
    readdir: (path) => readdirSync(path),
    isDir: (path) => statSync(path).isDirectory(),
  },
): ReadonlyArray<string> =>
  fsOps.exists(dir)
    ? [...fsOps.readdir(dir)].sort(byCodePoint).flatMap((name) => {
        const path = join(dir, name)
        return fsOps.isDir(path) ? filesUnder(path, pattern, fsOps) : pattern.test(name) ? [path] : []
      })
    : []

export type Check = { readonly label: string; readonly bytes: number; readonly unit: 'brotli' | 'gzip'; readonly budgetKb: number; readonly floorKb: number; readonly files: ReadonlyArray<string> }

type Manifest = Parameters<typeof routeAssets>[0]

export const measureBundles = async (dist: string): Promise<ReadonlyArray<Check> | { readonly error: string }> => {
  const client = join(dist, 'client/assets')
  const server = join(dist, 'server')
  const entry = join(server, 'index.js')
  if (!existsSync(client) || !existsSync(entry)) return { error: `No build under ${dist}. Run pnpm build first.` }
  const sum = (files: ReadonlyArray<string>, size: (bytes: Buffer) => number) => files.reduce((total, file) => total + size(readFileSync(file)), 0)
  const read = (path: string) => readFileSync(path, 'utf8')

  const worker = filesUnder(server, /\.(js|mjs|wasm)$/)
  const serverEntry = staticClosure([entry], read)

  const manifestFile = filesUnder(join(server, 'assets'), /^_tanstack-start-manifest.*\.js$/)[0]
  if (manifestFile === undefined) return { error: `No TanStack Start manifest under ${server}/assets.` }
  const module: { readonly tsrStartManifest: () => Manifest } = await import(pathToFileURL(manifestFile).href)
  const clientEntry = staticClosure(
    routeAssets(module.tsrStartManifest(), ['__root__']).map((name) => join(client, name)),
    read,
  )
  const clientEntrySet = new Set(clientEntry)
  const viewerEntry = filesUnder(client, /^Viewer\.client-.*\.js$/)
  const viewer = staticClosure(viewerEntry, read).filter((file) => !clientEntrySet.has(file))

  return [
    { label: 'viewer graph (Viewer.client minus root)', bytes: sum(viewer, brotli), unit: 'brotli', budgetKb: BUDGETS_KB.viewerBrotli, floorKb: FLOORS_KB.viewer, files: viewer },
    { label: 'Worker bundle (dist/server .js/.wasm)', bytes: sum(worker, gzip), unit: 'gzip', budgetKb: BUDGETS_KB.workerGzip, floorKb: FLOORS_KB.worker, files: worker },
    { label: 'server entry graph (static imports of index.js)', bytes: sum(serverEntry, gzip), unit: 'gzip', budgetKb: BUDGETS_KB.serverEntryGzip, floorKb: FLOORS_KB.serverEntry, files: serverEntry },
    { label: 'client entry graph (root route, static imports)', bytes: sum(clientEntry, brotli), unit: 'brotli', budgetKb: BUDGETS_KB.clientEntryBrotli, floorKb: FLOORS_KB.clientEntry, files: clientEntry },
  ]
}

export const verdict = (check: Check): 'ok' | 'OVER' | 'MISSING' =>
  kb(check.bytes) < check.floorKb ? 'MISSING' : kb(check.bytes) > check.budgetKb ? 'OVER' : 'ok'

const main = async () => {
  // Same output directory as vite.config.ts: production builds go to dist-production.
  const defaultDist = process.env['CLOUDFLARE_ENV'] === 'production' ? 'dist-production' : 'dist'
  const dist = resolve(process.argv.find((arg) => arg.startsWith('--dist='))?.slice('--dist='.length) ?? defaultDist)
  const verbose = process.argv.includes('--verbose')
  const result = await measureBundles(dist)
  if ('error' in result) {
    console.error(result.error)
    process.exitCode = 1
    return
  }
  for (const check of result) {
    const status = verdict(check)
    console.log(`${status.padEnd(7)} ${check.label.padEnd(50)} ${String(kb(check.bytes)).padStart(7)} / ${check.budgetKb} KB ${check.unit} (${check.files.length} files)`)
    if (verbose) for (const file of check.files) console.log(`          ${relative(dist, file)}`)
    if (status === 'MISSING') console.log(`FAIL: ${check.label} measures under ${check.floorKb} KB: the script no longer finds its files`)
    if (status === 'OVER') console.log(`FAIL: ${check.label} is over its ${check.budgetKb} KB ${check.unit} budget (scripts/checkBundles.ts)`)
    if (status !== 'ok') process.exitCode = 1
  }
  if (process.exitCode !== 1) console.log('ok: viewer, Worker, server entry and client entry within their budgets')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
