import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { filesUnder, measureBundles, relativeStaticImports, staticClosure, verdict, type Check } from './checkBundles'

describe('relativeStaticImports', () => {
  it('finds ./ and ../ static imports and re-exports, not import() or packages', () => {
    const code = 'import{a}from"./assets/a.js";import"../b.js";export{c}from"./c.js";const l=()=>import("./lazy.js");import r from"react"'
    expect(relativeStaticImports(code)).toEqual(['./assets/a.js', '../b.js', './c.js'])
  })
})

describe('staticClosure', () => {
  it('resolves each import against its importer and stops at cycles', () => {
    const files: Record<string, string> = {
      '/d/index.js': 'export{x}from"./assets/entry.js"',
      '/d/assets/entry.js': 'import"./react.js";import("./lazy.js")',
      '/d/assets/react.js': 'import"./entry.js"',
    }
    expect(staticClosure(['/d/index.js'], (path) => files[path] ?? '')).toEqual(['/d/index.js', '/d/assets/entry.js', '/d/assets/react.js'])
  })
})

describe('filesUnder', () => {
  it('sorts directory entries deterministically regardless of filesystem order', () => {
    const entries: Record<string, ReadonlyArray<string>> = {
      '/d': ['z.js', 'sub', 'a.js', 'ignore.txt'],
      '/d/sub': ['b.js', 'a.js'],
    }
    const found = filesUnder('/d', /\.js$/, {
      exists: (path) => path in entries,
      readdir: (path) => entries[path] ?? [],
      isDir: (path) => path in entries,
    })
    expect(found).toEqual(['/d/a.js', '/d/sub/a.js', '/d/sub/b.js', '/d/z.js'])
  })
})

describe('verdict', () => {
  const check = (bytes: number): Check => ({ label: 'x', bytes, unit: 'gzip', budgetKb: 100, floorKb: 10, files: [] })
  it('fails over the budget and under the floor', () => {
    expect(verdict(check(50_000))).toBe('ok')
    expect(verdict(check(100_000))).toBe('ok')
    expect(verdict(check(100_200))).toBe('OVER')
    expect(verdict(check(5_000))).toBe('MISSING')
  })
})

describe('measureBundles', () => {
  const dist = mkdtempSync(join(tmpdir(), 'bundles-'))
  afterAll(() => rmSync(dist, { recursive: true, force: true }))

  it('reports a missing build', async () => {
    expect(await measureBundles(join(dist, 'none'))).toEqual({ error: `No build under ${join(dist, 'none')}. Run pnpm build first.` })
  })

  it('measures each graph from a build', async () => {
    mkdirSync(join(dist, 'client/assets'), { recursive: true })
    mkdirSync(join(dist, 'server/assets'), { recursive: true })
    writeFileSync(join(dist, 'client/assets/Viewer.client-a.js'), 'import"./three.core-b.js";import"./dep-d.js";export const lazy=()=>import("./tools-h.js")')
    writeFileSync(join(dist, 'client/assets/three.core-b.js'), 'export const t=1')
    writeFileSync(join(dist, 'client/assets/tools-h.js'), 'export const tool=1')
    writeFileSync(join(dist, 'client/assets/index-c.js'), 'import"./dep-d.js"')
    writeFileSync(join(dist, 'client/assets/dep-d.js'), '')
    writeFileSync(join(dist, 'server/index.js'), 'export{default}from"./assets/worker-entry-e.js"')
    writeFileSync(join(dist, 'server/assets/worker-entry-e.js'), 'export default 1')
    writeFileSync(join(dist, 'server/assets/lazy-f.js'), 'export default 2')
    writeFileSync(
      join(dist, 'server/assets/_tanstack-start-manifest_v-g.js'),
      'export const tsrStartManifest=()=>({routes:{__root__:{preloads:["/assets/index-c.js"]}}})',
    )
    const result = await measureBundles(dist)
    if ('error' in result) throw new Error(result.error)
    expect(result.map((check) => [check.label.split(' (')[0], check.files.map((file) => file.slice(dist.length + 1))])).toEqual([
      ['viewer graph', ['client/assets/Viewer.client-a.js', 'client/assets/three.core-b.js']],
      ['Worker bundle', ['server/assets/_tanstack-start-manifest_v-g.js', 'server/assets/lazy-f.js', 'server/assets/worker-entry-e.js', 'server/index.js']],
      ['server entry graph', ['server/index.js', 'server/assets/worker-entry-e.js']],
      ['client entry graph', ['client/assets/index-c.js', 'client/assets/dep-d.js']],
    ])
    // Tiny files: every check is under its floor, so a broken build layout cannot pass.
    expect(result.map(verdict)).toEqual(['MISSING', 'MISSING', 'MISSING', 'MISSING'])
  })
})
