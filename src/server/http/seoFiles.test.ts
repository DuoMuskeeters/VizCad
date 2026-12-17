import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import * as AppConfig from '../services/AppConfig'
import type { Db } from '../services/Db'
import * as DbMemory from '../services/Db.memory'
import * as schema from '../db/schema'
import { Db as DbService } from '../services/Db'
import { sitemapLocalesOf } from '../programs/cms/public'
import { seedAuthor, seedPost } from '../testing/blog'
import { type SeoFile, seoFileResponse } from './seoFiles'

const meta = { requestId: null }
const site = { siteUrl: new URL('https://viz-cad.com') }
/** The test's own Db and config, so rows seeded in the test are what the handler reads. */
const layer = (config: Partial<AppConfig.AppConfig['Service']> = {}) => Layer.mergeAll(DbMemory.memory, AppConfig.memory({ ...site, ...config }))
const fetchFile = (file: SeoFile) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<Db | AppConfig.AppConfig>()
    const response = yield* seoFileResponse(file, Layer.succeedContext(context), meta)
    return { status: response.status, type: response.headers.get('content-type'), body: yield* Effect.promise(() => response.text()) }
  })
const get = (file: SeoFile, config: Partial<AppConfig.AppConfig['Service']> = {}) => fetchFile(file).pipe(Effect.provide(layer(config)))
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])

describe('robots.txt and sitemaps', () => {
  it.effect('robots.txt follows appEnv: production opens marketing, staging and development close everything', () =>
    Effect.gen(function* () {
      const prod = yield* get({ kind: 'robots' }, { appEnv: 'production' })
      assert.strictEqual(prod.status, 200)
      assert.strictEqual(prod.type, 'text/plain; charset=utf-8')
      assert.include(prod.body, 'Allow: /api/blog/image/')
      assert.include(prod.body, 'Sitemap: https://viz-cad.com/sitemap.xml')
      for (const appEnv of ['staging', 'development'] as const) {
        const closed = yield* get({ kind: 'robots' }, { appEnv })
        assert.include(closed.body, 'User-agent: *\nDisallow: /\n')
        assert.notInclude(closed.body, 'Sitemap:')
      }
    }))

  it('sitemap locales: en, the blog locales and every locale with a live listed page', () => {
    assert.deepStrictEqual([...sitemapLocalesOf([])], ['en'])
    assert.deepStrictEqual([...sitemapLocalesOf([{ pageKey: 'faq', live: ['en', 'fr'], lastmod: {} }])], ['en', 'fr'])
    assert.deepStrictEqual([...sitemapLocalesOf([{ pageKey: 'contact', live: ['en', 'de'], lastmod: {} }])], ['en', 'de'])
  })

  it.effect('a live page adds its locale: index, own sitemap with lastmod, hreflang alternates on both sides; closed pages stay out', () =>
    Effect.gen(function* () {
      const db = yield* DbService
      yield* db.use((d) =>
        d.insert(schema.pageSeo).values([
          { pageKey: 'pricing', locale: 'tr', live: true, publishedAt: new Date(1_800_000_000_000), updatedAt: new Date(1_800_000_000_000) },
          { pageKey: 'faq', locale: 'tr', live: false, updatedAt: new Date(1_800_000_000_000) },
          { pageKey: 'contact', locale: 'de', live: true, updatedAt: new Date(1_800_000_000_000) },
        ]),
      )
      const index = yield* fetchFile({ kind: 'sitemapIndex' })
      assert.deepStrictEqual(locs(index.body), ['https://viz-cad.com/sitemaps/en.xml', 'https://viz-cad.com/sitemaps/tr.xml', 'https://viz-cad.com/sitemaps/de.xml'])
      const tr = yield* fetchFile({ kind: 'sitemap', locale: 'tr' })
      assert.strictEqual(tr.status, 200)
      assert.deepStrictEqual(locs(tr.body), ['https://viz-cad.com/tr/pricing'])
      assert.include(tr.body, '<lastmod>2027-01-15T08:00:00.000Z</lastmod>')
      assert.include(tr.body, '<xhtml:link rel="alternate" hreflang="en" href="https://viz-cad.com/pricing"/>')
      assert.include(tr.body, '<xhtml:link rel="alternate" hreflang="tr" href="https://viz-cad.com/tr/pricing"/>')
      const en = yield* fetchFile({ kind: 'sitemap', locale: 'en' })
      assert.deepStrictEqual(locs(en.body), ['https://viz-cad.com/', 'https://viz-cad.com/pricing', 'https://viz-cad.com/faq', 'https://viz-cad.com/contact', 'https://viz-cad.com/blog'])
      assert.include(en.body, '<xhtml:link rel="alternate" hreflang="tr" href="https://viz-cad.com/tr/pricing"/>')
      assert.notInclude(en.body, '/tr/faq')
      // A live contact page: its own sitemap entry with hreflang both ways.
      assert.include(en.body, '<xhtml:link rel="alternate" hreflang="de" href="https://viz-cad.com/de/contact"/>')
      const de = yield* fetchFile({ kind: 'sitemap', locale: 'de' })
      assert.deepStrictEqual(locs(de.body), ['https://viz-cad.com/de/contact'])
      assert.strictEqual((yield* fetchFile({ kind: 'sitemap', locale: 'es' })).status, 404)
    }).pipe(Effect.provide(layer())))

  it.effect('/sitemap.xml is the index and lists one sitemap per sitemap locale', () =>
    Effect.gen(function* () {
      const index = yield* get({ kind: 'sitemapIndex' })
      assert.strictEqual(index.status, 200)
      assert.strictEqual(index.type, 'application/xml; charset=utf-8')
      assert.deepStrictEqual(locs(index.body), ['https://viz-cad.com/sitemaps/en.xml'])
    }))

  it.effect('the en sitemap lists the en pages (and the empty blog) with alternates; a locale without a sitemap is 404', () =>
    Effect.gen(function* () {
      const en = yield* get({ kind: 'sitemap', locale: 'en' })
      assert.strictEqual(en.status, 200)
      assert.deepStrictEqual(locs(en.body), ['https://viz-cad.com/', 'https://viz-cad.com/pricing', 'https://viz-cad.com/faq', 'https://viz-cad.com/contact', 'https://viz-cad.com/blog'])
      assert.include(en.body, '<xhtml:link rel="alternate" hreflang="en" href="https://viz-cad.com/"/>')
      assert.include(en.body, '<xhtml:link rel="alternate" hreflang="x-default" href="https://viz-cad.com/"/>')
      for (const locale of ['tr', 'de', 'es', 'fr'] as const) {
        const missing = yield* get({ kind: 'sitemap', locale })
        assert.strictEqual(missing.status, 404, locale)
      }
    }))

  it.effect('the en sitemap lists the blog, public posts with lastmod and alternates, and authors with posts', () =>
    Effect.gen(function* () {
      yield* seedAuthor('ada')
      yield* seedAuthor('bob', { slug: null })
      yield* seedPost({ id: 'p1', slug: 'first', publishedAt: 1_700_000_000 })
      yield* seedPost({ id: 'p2', slug: 'second', publishedAt: 1_700_001_000, authorId: 'bob' })
      yield* seedPost({ id: 'p3', slug: 'legacy-only', translated: false })
      yield* seedPost({ id: 'p4', slug: 'gone', status: 'archived' })
      const en = yield* fetchFile({ kind: 'sitemap', locale: 'en' })
      assert.deepStrictEqual(locs(en.body), [
        'https://viz-cad.com/',
        'https://viz-cad.com/pricing',
        'https://viz-cad.com/faq',
        'https://viz-cad.com/contact',
        'https://viz-cad.com/blog',
        'https://viz-cad.com/blog/second',
        'https://viz-cad.com/blog/first',
        'https://viz-cad.com/authors/ada',
      ])
      assert.include(en.body, '<lastmod>2023-11-14T22:30:05.000Z</lastmod>')
      assert.include(en.body, '<xhtml:link rel="alternate" hreflang="x-default" href="https://viz-cad.com/blog/first"/>')
      assert.notInclude(en.body, '/blog/page/')
    }).pipe(Effect.provide(layer())))

  it.effect('RSS lists the newest public posts; a locale outside blogLocales is 404', () =>
    Effect.gen(function* () {
      yield* seedAuthor('ada')
      yield* seedPost({ id: 'p1', slug: 'first' })
      yield* seedPost({ id: 'p2', slug: 'legacy-only', translated: false })
      const rss = yield* fetchFile({ kind: 'rss', locale: 'en' })
      assert.strictEqual(rss.status, 200)
      assert.strictEqual(rss.type, 'application/rss+xml; charset=utf-8')
      assert.include(rss.body, '<link>https://viz-cad.com/blog/first</link>')
      assert.notInclude(rss.body, 'legacy-only')
      assert.strictEqual((yield* fetchFile({ kind: 'rss', locale: 'tr' })).status, 404)
    }).pipe(Effect.provide(layer())))

  it.effect('llms.txt lists the landing, the blog, the newest en posts and the locale home pages', () =>
    Effect.gen(function* () {
      yield* seedAuthor('ada')
      yield* seedPost({ id: 'p1', slug: 'first' })
      const llms = yield* fetchFile({ kind: 'llms' })
      assert.strictEqual(llms.type, 'text/plain; charset=utf-8')
      assert.isTrue(llms.body.startsWith('# VizCad\n\n> '))
      assert.include(llms.body, '- [Title first](https://viz-cad.com/blog/first): Excerpt first')
      assert.include(llms.body, '- [Pricing](https://viz-cad.com/pricing): ')
      assert.include(llms.body, '- [FAQ](https://viz-cad.com/faq): ')
      // Pages that do not exist yet are not promised (03 §6); closed locale homes are copies of `en`.
      assert.notInclude(llms.body, '/contact')
      assert.include(llms.body, '- [English](https://viz-cad.com/)')
      assert.notInclude(llms.body, '/tr)')
    }).pipe(Effect.provide(layer())))
})
