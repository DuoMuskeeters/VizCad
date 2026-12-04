import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { closeOver, marketingBranches, measureMarketing, routeAssets, staticImports } from './checkMarketingJs'

describe('staticImports', () => {
  it('finds static imports and re-exports, not dynamic import()', () => {
    const code = 'import{a as b}from"./a-1.js";import"./side-2.js";export{c}from"./c-3.js";const l=()=>import("./lazy-4.js");import * as ns from "./ns-5.js"'
    expect(staticImports(code)).toEqual(['a-1.js', 'side-2.js', 'c-3.js', 'ns-5.js'])
  })

  it('ignores bare and absolute specifiers', () => {
    expect(staticImports('import x from"react";import y from"/assets/y.js"')).toEqual([])
  })
})

const manifest = {
  routes: {
    __root__: { children: ['/{-$locale}', '/app'], preloads: ['/assets/index.js', '/assets/router.js'], scripts: [{ attrs: { src: '/assets/index.js' } }] },
    '/{-$locale}': { children: ['/{-$locale}/', '/{-$locale}/blog/rss.xml'], preloads: ['/assets/locale.js'] },
    '/{-$locale}/': { preloads: ['/assets/home.js'] },
    '/{-$locale}/blog/rss.xml': {},
    '/app': { preloads: ['/assets/app.js'] },
  },
}

describe('manifest walk', () => {
  it('lists page routes under the marketing layout, without server-only routes', () => {
    expect(marketingBranches(manifest)).toEqual([['__root__', '/{-$locale}', '/{-$locale}/']])
  })

  it('collects root, layout and leaf assets once', () => {
    expect(routeAssets(manifest, ['__root__', '/{-$locale}', '/{-$locale}/'])).toEqual(['index.js', 'router.js', 'locale.js', 'home.js'])
  })

  it('closes over static imports, once each, through cycles', () => {
    const files: Record<string, string> = { 'a.js': 'import"./b.js"', 'b.js': 'import"./a.js";import"./c.js";import("./lazy.js")', 'c.js': '' }
    expect(closeOver(['a.js'], (name) => files[name] ?? '')).toEqual(['a.js', 'b.js', 'c.js'])
  })
})

describe('measureMarketing', () => {
  const dist = mkdtempSync(join(tmpdir(), 'marketing-js-'))
  afterAll(() => rmSync(dist, { recursive: true, force: true }))

  it('sums the initial chunks of each marketing page, not app or lazy chunks', async () => {
    mkdirSync(join(dist, 'server/assets'), { recursive: true })
    mkdirSync(join(dist, 'client/assets'), { recursive: true })
    writeFileSync(join(dist, 'server/assets/_tanstack-start-manifest_v-x.js'), `export const tsrStartManifest = () => (${JSON.stringify(manifest)})`)
    const chunks: Record<string, string> = {
      'index.js': 'import"./shared.js";const x=()=>import("./lazy.js")',
      'router.js': 'r'.repeat(100),
      'locale.js': '',
      'home.js': 'import"./shared.js"',
      'shared.js': 's'.repeat(50),
      'lazy.js': 'l'.repeat(5000),
      'app.js': 'a'.repeat(5000),
    }
    for (const [name, code] of Object.entries(chunks)) writeFileSync(join(dist, 'client/assets', name), code)
    const result = await measureMarketing(dist)
    if ('error' in result) throw new Error(result.error)
    expect(result.pages.map((page) => page.route)).toEqual(['/{-$locale}/'])
    const page = result.pages[0]
    expect(page?.chunks.map((chunk) => chunk.name).sort()).toEqual(['home.js', 'index.js', 'locale.js', 'router.js', 'shared.js'])
    expect(page?.total.raw).toBe(Object.entries(chunks).filter(([name]) => !['lazy.js', 'app.js'].includes(name)).reduce((sum, [, code]) => sum + code.length, 0))
  })

  it('reports a missing build', async () => {
    expect(await measureMarketing(join(dist, 'nope'))).toEqual({ error: expect.stringContaining('Run pnpm build first') })
  })
})
