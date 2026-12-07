import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Review 2026-12-07 S-F2: a Worker-side `storage.put` of a workspace object must queue its key first (`reserveKey`), or a
 * request that dies between the put and the batch leaves an object nothing ever deletes. This scans the programs: each
 * `.put(` call needs a `reserveKey(` earlier in the same function body (the 40 lines before it).
 */
const root = fileURLToPath(new URL('.', import.meta.url))

/** Puts that may skip the reservation, with the reason. */
const EXEMPT: Readonly<Record<string, string>> = {
  // blog/ keys: the drain never deletes them (docs/09 §5.3), so a reservation would be dropped without effect; an
  // orphan costs storage only and the write paths already remove their object when the row surely is absent.
  'cms/assets.ts': 'blog/ keys are never deleted by the drain',
}

const sources = (dir: string): Array<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })

describe('storage.put in programs', () => {
  it('is preceded by reserveKey in the same function', () => {
    const missing: Array<string> = []
    for (const path of sources(root)) {
      const name = relative(root, path)
      if (EXEMPT[name] !== undefined) continue
      const lines = readFileSync(path, 'utf8').split('\n')
      lines.forEach((line, at) => {
        if (!/\bstorage\.put\(/.test(line)) return
        const before = lines.slice(Math.max(0, at - 40), at)
        const starts = before.flatMap((l, i) => (/^export const|^const \w+ = Effect\.fn/.test(l) ? [i] : []))
        if (!before.slice(starts.at(-1) ?? 0).some((l) => /\breserveKey\(/.test(l))) missing.push(`${name}:${at + 1}`)
      })
    }
    expect(missing).toEqual([])
  })

  it('the exemptions still exist (an exemption for a file without puts is stale)', () => {
    for (const name of Object.keys(EXEMPT)) expect(readFileSync(join(root, name), 'utf8')).toMatch(/\bstorage\.put\(/)
  })
})
