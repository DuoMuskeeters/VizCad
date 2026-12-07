import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Marketing pages speak the URL's language (K2, C-M4/M5): no visible text or landmark name is written into the markup of
 * the public routes, the root 404 or the marketing components. Texts come from the registry (`shared.*`), the blog's or the
 * legal pages' typed text objects (all five locales). The brand name is the one allowed literal.
 */
const SRC = resolve(import.meta.dirname, '../..')
const filesUnder = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return filesUnder(path)
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : []
  })

const FILES = [join(SRC, 'routes/__root.tsx'), join(SRC, 'components/NotFound.tsx'), ...filesUnder(join(SRC, 'routes/{-$locale}')), ...filesUnder(join(SRC, 'components/marketing'))]
const ALLOWED = new Set(['VizCad', '© VizCad'])

/** `aria-label="…"`, `title="…"`/`body="…"` props and JSX text with a letter: the places a hard-coded sentence hides. */
const literals = (code: string): ReadonlyArray<string> => [
  ...[...code.matchAll(/\b(?:aria-label|title|body|alt|placeholder)="([^"]*[A-Za-z][^"]*)"/g)].map((m) => m[1] ?? ''),
  ...[...code.matchAll(/[>}]([^<>{}]*[A-Za-z][^<>{}]*)[<{]/g)]
    .map((m) => (m[1] ?? '').replace(/\s+/g, ' ').trim())
    .filter((text) => !/[=;()'"`:,?|&[\]]|\bfrom\b|^\/|^(?:as|in|of|import|export|return|const|type|interface|function|catch|else|try|finally)\b/.test(text)),
].filter((text) => !ALLOWED.has(text))

describe('no hard-coded text in marketing markup', () => {
  it('finds none', () => {
    const found = FILES.flatMap((path) => literals(readFileSync(path, 'utf8')).map((text) => `${relative(SRC, path)}: ${text}`))
    expect(found).toEqual([])
  })
})
