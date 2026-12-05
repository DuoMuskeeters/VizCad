import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Marketing pages never pull the toast (`useToast`, `components/ui/Toast.tsx`, radix Toast) into their bundle
 * (docs/12 "Pazarlama JS bütçesi"). Marketing files are the ones `pnpm size:marketing` measures: the root route and
 * every route under the `/{-$locale}` layout (scripts/checkMarketingJs.ts `MARKETING_LAYOUT`), plus the marketing
 * components. The check follows their static imports transitively (as the bundler does); dynamic `import()` and
 * `import type` are not followed, since they add nothing to a page's initial JS.
 */
const SRC = resolve(import.meta.dirname, '../..')
const TOAST = join(SRC, 'components/ui/Toast.tsx')

const filesUnder = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return filesUnder(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })

const ROOTS = [join(SRC, 'routes/__root.tsx'), ...filesUnder(join(SRC, 'routes/{-$locale}')), ...filesUnder(join(SRC, 'components/marketing'))]

/** Static value imports and re-exports of a module (`import x from`, `import 'x'`, `export … from`), not `import()` or `import type`. */
const staticSpecifiers = (code: string): ReadonlyArray<string> =>
  [...code.matchAll(/(?:\bimport|\bexport)\s*(type\s+)?(?:[\w*{}\s,$]+?\s*from\s*)?["']([^"']+)["']/g)].flatMap((m) =>
    m[1] === undefined && m[2] !== undefined ? [m[2]] : [],
  )

/** A project file for `#/…` and relative specifiers; packages and `?raw` assets resolve to nothing. */
const resolveLocal = (from: string, specifier: string): string | undefined => {
  if (specifier.includes('?')) return undefined
  const base = specifier.startsWith('#/') ? join(SRC, specifier.slice(2)) : specifier.startsWith('.') ? resolve(dirname(from), specifier) : undefined
  if (base === undefined) return undefined
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((p) => existsSync(p) && statSync(p).isFile())
}

/** Every project module the roots load statically, with the module that first imported it. */
const closure = (roots: ReadonlyArray<string>): ReadonlyMap<string, string> => {
  const parent = new Map<string, string>(roots.map((r) => [r, r]))
  const queue = [...roots]
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    for (const specifier of staticSpecifiers(readFileSync(file, 'utf8'))) {
      const target = resolveLocal(file, specifier)
      if (target !== undefined && !parent.has(target)) {
        parent.set(target, file)
        queue.push(target)
      }
    }
  }
  return parent
}

const chain = (parent: ReadonlyMap<string, string>, file: string): string => {
  const steps = [file]
  for (let at = parent.get(file); at !== undefined && at !== steps[steps.length - 1]; at = parent.get(at)) steps.push(at)
  return steps.reverse().map((p) => relative(SRC, p)).join(' → ')
}

describe('marketing bundle', () => {
  it('finds the marketing files', () => {
    expect(ROOTS.some((f) => f.endsWith('MarketingShell.tsx'))).toBe(true)
    expect(ROOTS.some((f) => f.endsWith('pricing.tsx'))).toBe(true)
    expect(staticSpecifiers(`import { a } from './a'\nimport type { B } from './b'\nexport { c } from "./c"\nconst d = await import('./d')\nimport './e.css'`)).toEqual(['./a', './c', './e.css'])
  })

  it('no marketing route or component imports the toast, directly or through other modules', () => {
    const loaded = closure(ROOTS)
    const offenders = [...loaded.keys()].filter((file) => file === TOAST || (file !== TOAST && /\buseToast\b/.test(readFileSync(file, 'utf8'))))
    expect(offenders.map((file) => chain(loaded, file))).toEqual([])
  })
})
