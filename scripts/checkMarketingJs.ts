/**
 * Initial JS of each marketing page after `pnpm build` (docs/12 §7.5: marketing first-load JS ≤ 120 KB gzip).
 * Usage: node scripts/checkMarketingJs.ts [--verbose]. Exit code 1 when a page is over budget.
 *
 * A page's initial JS is what the SSR HTML loads before any interaction: the entry script and modulepreload links
 * of the root route and every route on the matched branch (TanStack Start manifest), closed over the static
 * imports of those chunks. Dynamic `import()` chunks are not counted; they load later or never.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

export const BUDGET_KB = 120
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

const kb = (bytes: number) => Math.round(bytes / 100) / 10

const main = async () => {
  const dist = resolve(process.argv.find((arg) => arg.startsWith('--dist='))?.slice('--dist='.length) ?? 'dist')
  const verbose = process.argv.includes('--verbose')
  const serverAssets = join(dist, 'server/assets')
  const clientAssets = join(dist, 'client/assets')
  const manifestFile = existsSync(serverAssets) ? readdirSync(serverAssets).find((name) => /^_tanstack-start-manifest.*\.js$/.test(name)) : undefined
  if (manifestFile === undefined) {
    console.error(`No TanStack Start manifest under ${serverAssets}. Run pnpm build first.`)
    process.exitCode = 1
    return
  }
  const module = (await import(pathToFileURL(join(serverAssets, manifestFile)).href)) as { tsrStartManifest: () => Manifest }
  const manifest = module.tsrStartManifest()
  const sizes = new Map<string, { raw: number; gzip: number }>()
  const read = (name: string) => readFileSync(join(clientAssets, name), 'utf8')
  const size = (name: string) => {
    const cached = sizes.get(name)
    if (cached !== undefined) return cached
    const bytes = readFileSync(join(clientAssets, name))
    const measured = { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length }
    sizes.set(name, measured)
    return measured
  }

  const branches = marketingBranches(manifest)
  if (branches.length === 0) {
    console.error(`No marketing routes under ${MARKETING_LAYOUT} in the manifest.`)
    process.exitCode = 1
    return
  }
  let worst = 0
  for (const branch of branches) {
    const chunks = closeOver(routeAssets(manifest, branch), read)
    const total = chunks.map(size).reduce((a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip }), { raw: 0, gzip: 0 })
    worst = Math.max(worst, total.gzip)
    const leaf = branch[branch.length - 1] ?? ''
    const status = kb(total.gzip) > BUDGET_KB ? 'OVER' : 'ok'
    console.log(`${status.padEnd(4)} ${leaf.padEnd(32)} ${String(chunks.length).padStart(3)} chunks  ${kb(total.raw)} KB raw / ${kb(total.gzip)} KB gzip`)
    if (verbose) {
      for (const name of [...chunks].sort((a, b) => size(b).gzip - size(a).gzip)) {
        console.log(`       ${name.padEnd(48)} ${kb(size(name).raw)} KB raw / ${kb(size(name).gzip)} KB gzip`)
      }
    }
  }
  if (kb(worst) > BUDGET_KB) {
    console.log(`FAIL: marketing initial JS ${kb(worst)} KB gzip is over the ${BUDGET_KB} KB budget (docs/12 §7.5)`)
    process.exitCode = 1
  } else console.log(`marketing initial JS within budget (worst ${kb(worst)} / ${BUDGET_KB} KB gzip)`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
