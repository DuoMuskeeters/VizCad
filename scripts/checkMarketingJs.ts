/**
 * Initial JS of each marketing page after `pnpm build` (docs/12 §7.5: marketing first-load JS ≤ 120 KB, measured
 * brotli since 2026-12-04: Cloudflare serves brotli to browsers, so that is the size on the wire).
 * Usage: `pnpm size:marketing` (node scripts/checkMarketingJs.ts [--verbose] [--dist=dist]). `pnpm build` and
 * `pnpm deploy:staging` run it after `vite build`.
 *
 * Exit code 1 when a page is over CEILING_KB brotli, or measures under FLOOR_KB (the build format changed and the
 * script no longer finds the chunks: a false pass). Every route's options live in the entry chunk, so each new route
 * grows every page a little; the ceiling leaves room for 6d over the TARGET_KB goal. Lower it whenever pages shrink,
 * never raise it without a reason in docs/12 ("Pazarlama JS bütçesi").
 *
 * A page's initial JS is what the SSR HTML loads before any interaction: the entry script and modulepreload links
 * of the root route and every route on the matched branch (TanStack Start manifest), closed over the static
 * imports of those chunks. Dynamic `import()` chunks are not counted; they load later or never.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

export const TARGET_KB = 120
export const CEILING_KB = 125
/** The framework alone is ~100 KB brotli; less means the script missed chunks. */
export const FLOOR_KB = 60
const MARKETING_LAYOUT = '/{-$locale}'

type ManifestRoute = {
  readonly children?: ReadonlyArray<string>
  readonly preloads?: ReadonlyArray<string>
  readonly scripts?: ReadonlyArray<{ readonly attrs?: { readonly src?: string } }>
}
type Manifest = { readonly routes: Readonly<Record<string, ManifestRoute>> }

/** Static imports of an ES chunk (`import x from "./a.js"`, `import "./a.js"`, `export … from "./a.js"`), not `import()`. */
export const staticImports = (code: string): ReadonlyArray<string> => {
  const found = new Set<string>()
  for (const match of code.matchAll(/(?:\bimport|\bexport)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["']\.\/([^"']+\.js)["']/g)) {
    const name = match[1]
    if (name !== undefined) found.add(name)
  }
  return [...found]
}

/** Root + layout + leaf assets of one route (manifest order), as file names under `assets/`. */
export const routeAssets = (manifest: Manifest, branch: ReadonlyArray<string>): ReadonlyArray<string> => {
  const names = new Set<string>()
  for (const id of branch) {
    const route = manifest.routes[id]
    if (route === undefined) continue
    for (const src of [...(route.preloads ?? []), ...(route.scripts ?? []).flatMap((s) => (s.attrs?.src === undefined ? [] : [s.attrs.src]))]) {
      if (src.startsWith('/assets/') && src.endsWith('.js')) names.add(src.slice('/assets/'.length))
    }
  }
  return [...names]
}

/** Transitive closure of static imports from the given chunks. */
export const closeOver = (start: ReadonlyArray<string>, read: (name: string) => string): ReadonlyArray<string> => {
  const seen = new Set<string>()
  const queue = [...start]
  while (queue.length > 0) {
    const name = queue.shift()
    if (name === undefined || seen.has(name)) continue
    seen.add(name)
    queue.push(...staticImports(read(name)))
  }
  return [...seen]
}

/** Leaf routes under the marketing layout that render a page (server-only routes such as `rss.xml` have no chunks). */
export const marketingBranches = (manifest: Manifest): ReadonlyArray<ReadonlyArray<string>> =>
  (manifest.routes[MARKETING_LAYOUT]?.children ?? [])
    .filter((id) => (manifest.routes[id]?.preloads ?? []).length > 0)
    .map((id) => ['__root__', MARKETING_LAYOUT, id])

export type Size = { readonly raw: number; readonly gzip: number; readonly brotli: number }
export type PageJs = { readonly route: string; readonly chunks: ReadonlyArray<{ readonly name: string } & Size>; readonly total: Size }

const sizeOf = (bytes: Buffer): Size => ({
  raw: bytes.length,
  gzip: gzipSync(bytes, { level: 9 }).length,
  brotli: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
})

/** Initial JS of every marketing page of a build (`dist/server` for the manifest, `dist/client/assets` for chunks). */
export const measureMarketing = async (dist: string): Promise<{ readonly pages: ReadonlyArray<PageJs> } | { readonly error: string }> => {
  const serverAssets = join(dist, 'server/assets')
  const clientAssets = join(dist, 'client/assets')
  const manifestFile = existsSync(serverAssets) ? readdirSync(serverAssets).find((name) => /^_tanstack-start-manifest.*\.js$/.test(name)) : undefined
  if (manifestFile === undefined) return { error: `No TanStack Start manifest under ${serverAssets}. Run pnpm build first.` }
  const module = (await import(pathToFileURL(join(serverAssets, manifestFile)).href)) as { tsrStartManifest: () => Manifest }
  const manifest = module.tsrStartManifest()
  const branches = marketingBranches(manifest)
  if (branches.length === 0) return { error: `No marketing routes under ${MARKETING_LAYOUT} in the manifest.` }
  const sizes = new Map<string, Size>()
  const size = (name: string): Size => {
    const measured = sizes.get(name) ?? sizeOf(readFileSync(join(clientAssets, name)))
    sizes.set(name, measured)
    return measured
  }
  const pages = branches.map((branch): PageJs => {
    const chunks = closeOver(routeAssets(manifest, branch), (name) => readFileSync(join(clientAssets, name), 'utf8'))
      .map((name) => ({ name, ...size(name) }))
      .sort((a, b) => b.gzip - a.gzip)
    const total = chunks.reduce((a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip, brotli: a.brotli + b.brotli }), { raw: 0, gzip: 0, brotli: 0 })
    return { route: branch[branch.length - 1] ?? '', chunks, total }
  })
  return { pages }
}

const kb = (bytes: number) => Math.round(bytes / 100) / 10

const main = async () => {
  // Same output directory as vite.config.ts: production builds (Faz 9 cutover) go to dist-production.
  const defaultDist = process.env['CLOUDFLARE_ENV'] === 'production' ? 'dist-production' : 'dist'
  const dist = resolve(process.argv.find((arg) => arg.startsWith('--dist='))?.slice('--dist='.length) ?? defaultDist)
  const verbose = process.argv.includes('--verbose')
  const result = await measureMarketing(dist)
  if ('error' in result) {
    console.error(result.error)
    process.exitCode = 1
    return
  }
  let worst = 0
  let least = Number.POSITIVE_INFINITY
  for (const { route, chunks, total } of result.pages) {
    worst = Math.max(worst, total.brotli)
    least = Math.min(least, total.brotli)
    const status = kb(total.brotli) > CEILING_KB ? 'OVER' : kb(total.brotli) > TARGET_KB ? 'high' : 'ok'
    console.log(
      `${status.padEnd(4)} ${route.padEnd(32)} ${String(chunks.length).padStart(3)} chunks  ${kb(total.raw)} KB raw / ${kb(total.gzip)} KB gzip / ${kb(total.brotli)} KB brotli`,
    )
    if (verbose) for (const chunk of chunks) console.log(`       ${chunk.name.padEnd(48)} ${kb(chunk.raw)} KB raw / ${kb(chunk.gzip)} KB gzip / ${kb(chunk.brotli)} KB brotli`)
  }
  if (result.pages.length === 0 || kb(least) < FLOOR_KB) {
    console.log(`FAIL: a marketing page measures ${kb(least)} KB brotli, under the ${FLOOR_KB} KB floor: the script no longer finds the page's chunks`)
    process.exitCode = 1
  } else if (worst / 1000 > CEILING_KB) {
    console.log(`FAIL: marketing initial JS ${kb(worst)} KB brotli is over the ${CEILING_KB} KB ceiling (docs/12 §7.5, "Pazarlama JS bütçesi")`)
    process.exitCode = 1
  } else if (kb(worst) > TARGET_KB) {
    console.log(`ok: worst ${kb(worst)} KB brotli, under the ${CEILING_KB} KB ceiling; the §7.5 target is ${TARGET_KB} KB (docs/12 "Pazarlama JS bütçesi")`)
  } else console.log(`ok: worst ${kb(worst)} KB brotli, within the ${TARGET_KB} KB target (docs/12 §7.5)`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
