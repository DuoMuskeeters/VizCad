import { assert, describe, it } from '@effect/vitest'
import { and, eq } from 'drizzle-orm'
import { Effect, Layer, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import * as schema from '../../db/schema'
import * as AppConfig from '../../services/AppConfig'
import { type Cache, CachePurges, memoryWith, type MemoryOptions } from '../../services/Cache'
import { Db } from '../../services/Db'
import * as DbMemory from '../../services/Db.memory'
import * as Storage from '../../services/Storage'
import { pngBytes } from '../../testing/cmsImages'
import { caller, rows, seedUser, T0 } from '../../testing/fixtures'
import { uploadAsset } from './assets'
import { listPages, publishPageSeo, savePageSeoDraft, setPageLive } from './pages'
import { getPublicPage, llmsSummary, sitemapPages } from './pagesPublic'
import { saveSettings } from './settings'
import { publishTexts, saveTextDrafts } from './siteTexts'

const layer = (cache: MemoryOptions) => Layer.mergeAll(DbMemory.memory, memoryWith(cache), Storage.memory).pipe(Layer.provideMerge(AppConfig.memory()))
const run = <A, E, R extends Db | CachePurges | Cache | Storage.Storage | Storage.MemoryStorageControl | AppConfig.AppConfig>(body: Effect.Effect<A, E, R>, cache: MemoryOptions = {}) =>
  TestClock.setTime(T0 * 1000).pipe(Effect.andThen(seedUser('ada')), Effect.andThen(body), Effect.provide(layer(cache)))

const admin = caller('ada')
const tagOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.flip, Effect.map((e) => e._tag))
const seoRow = (pageKey: string, locale: 'en' | 'tr' | 'de') =>
  Db.use((db) => db.use((d) => d.select().from(schema.pageSeo).where(and(eq(schema.pageSeo.pageKey, pageKey), eq(schema.pageSeo.locale, locale))).limit(1))).pipe(Effect.map((r) => r[0]))
const queued = rows('cachePurges').pipe(Effect.map((r) => [...new Set(r.map((x) => `${x.kind}:${x.target}`))].sort()))
const resetQueue = Db.use((db) => db.use((d) => d.delete(schema.cachePurges)))
const image = (salt: number) => uploadAsset({ bytes: pngBytes(1200, 630, salt) }, admin).pipe(Effect.map((r) => r.asset))

const deTexts = (value: string) =>
  saveTextDrafts(
    {
      drafts: [
        ...['pricing.meta.title', 'pricing.meta.description', 'pricing.title', 'pricing.lead', 'pricing.free.name', 'pricing.free.cta', 'pricing.contact.title', 'pricing.contact.body', 'pricing.contact.cta'].map((key) => ({ key, locale: 'de' as const, value })),
        { key: 'pricing.free.storage', locale: 'de', value: '{storage}' },
        { key: 'pricing.free.fileSize', locale: 'de', value: '{size}' },
        { key: 'pricing.free.seats', locale: 'de', value: '{count}' },
        { key: 'pricing.free.guests', locale: 'de', value: '{count}' },
        { key: 'pricing.free.trash', locale: 'de', value: '{days}' },
        ...['shared.nav.signIn', 'shared.nav.startFree', 'shared.footer.pricing', 'shared.footer.faq', 'shared.footer.blog', 'shared.footer.contact', 'shared.footer.privacy', 'shared.footer.terms', 'shared.footer.cookies', 'shared.footer.kvkk', 'shared.error.title', 'shared.error.body'].map((key) => ({ key, locale: 'de' as const, value })),
      ],
    },
    admin,
  )

describe('setPageLive (docs/12 §6.2)', () => {
  it.effect('opens tr (complete in code): own canonical locale, live map, sitemap; purges the host and every sitemap', () =>
    run(Effect.gen(function* () {
      const before = yield* getPublicPage('pricing', 'tr')
      assert.strictEqual(before.contentLocale, 'en')
      assert.strictEqual(before.texts['pricing.title'], 'Pricing')
      assert.deepStrictEqual(before.livePages.pricing, ['en'])

      const result = yield* setPageLive({ pageKey: 'pricing', locale: 'tr', live: true }, admin)
      assert.isAbove(result.purgeTargets, 0)
      const after = yield* getPublicPage('pricing', 'tr')
      assert.strictEqual(after.contentLocale, 'tr')
      assert.strictEqual(after.texts['pricing.title'], 'Fiyatlandırma')
      assert.strictEqual(after.seo.title, 'Fiyatlandırma · VizCad')
      assert.deepStrictEqual(after.livePages.pricing, ['en', 'tr'])
      assert.deepStrictEqual(after.livePages.faq, ['en'])
      const targets = yield* queued
      // Every marketing page's footer links change in that locale: a host purge, plus the sitemaps.
      assert.include(targets, 'host:vizcad.test')
      for (const path of ['/sitemaps/en.xml', '/sitemaps/tr.xml', '/sitemap.xml']) assert.include(targets, `url:https://vizcad.test${path}`)

      const sitemap = yield* sitemapPages
      assert.deepStrictEqual(sitemap.find((p) => p.pageKey === 'pricing')?.live, ['en', 'tr'])
      assert.strictEqual(sitemap.find((p) => p.pageKey === 'pricing')?.lastmod.tr, T0)

      // Closing again is always allowed; the same state is a no-op without purges.
      yield* resetQueue
      const same = yield* setPageLive({ pageKey: 'pricing', locale: 'tr', live: true }, admin)
      assert.strictEqual(same.purgeTargets, 0)
      assert.deepStrictEqual(yield* queued, [])
      yield* setPageLive({ pageKey: 'pricing', locale: 'tr', live: false }, admin)
      assert.strictEqual((yield* getPublicPage('pricing', 'tr')).contentLocale, 'en')
    })))

  it.effect('refuses a locale with missing translations and lists them; D1 texts complete it', () =>
    run(Effect.gen(function* () {
      const failure = yield* setPageLive({ pageKey: 'pricing', locale: 'de', live: true }, admin).pipe(Effect.flip)
      assert.strictEqual(failure._tag, 'TranslationIncomplete')
      if (failure._tag === 'TranslationIncomplete') {
        assert.include(failure.missing, 'pricing.title')
        assert.include(failure.missing, 'shared.nav.signIn')
      }
      assert.strictEqual(yield* seoRow('pricing', 'de'), undefined)
      // Drafts do not count: only published values.
      yield* deTexts('Text')
      assert.strictEqual(yield* tagOf(setPageLive({ pageKey: 'pricing', locale: 'de', live: true }, admin)), 'TranslationIncomplete')
      yield* publishTexts({ group: 'pricing', locale: 'de' }, admin)
      yield* publishTexts({ group: 'shared', locale: 'de' }, admin)
      yield* setPageLive({ pageKey: 'pricing', locale: 'de', live: true }, admin)
      assert.strictEqual((yield* seoRow('pricing', 'de'))?.live, true)
      assert.strictEqual((yield* getPublicPage('pricing', 'de')).texts['pricing.title'], 'Text')
    })))

  it.effect('en cannot be closed; unknown pages are refused; without purge config nothing is written', () =>
    Effect.gen(function* () {
      yield* run(Effect.gen(function* () {
        assert.strictEqual(yield* tagOf(setPageLive({ pageKey: 'pricing', locale: 'en', live: false }, admin)), 'ValidationError')
        assert.strictEqual(yield* tagOf(setPageLive({ pageKey: 'blog', locale: 'tr', live: true }, admin)), 'UnknownPage')
        assert.strictEqual(yield* tagOf(savePageSeoDraft({ pageKey: 'nope', locale: 'tr', title: 'x', description: null, ogAssetId: null }, admin)), 'UnknownPage')
      }))
      yield* run(Effect.gen(function* () {
        assert.strictEqual(yield* tagOf(setPageLive({ pageKey: 'pricing', locale: 'tr', live: true }, admin)), 'CacheError')
        assert.strictEqual(yield* seoRow('pricing', 'tr'), undefined)
      }), { configured: false })
    }))
})

describe('page SEO', () => {
  it.effect('a draft changes nothing; publishing copies it, purges the page (en: every locale); the og image falls back to defaultOg', () =>
    run(Effect.gen(function* () {
      const og = yield* image(1)
      const fallback = yield* image(2)
      yield* savePageSeoDraft({ pageKey: 'faq', locale: 'en', title: '  Help  ', description: 'Answers', ogAssetId: og.id }, admin)
      assert.strictEqual((yield* getPublicPage('faq', 'en')).seo.title, 'Frequently asked questions · VizCad')
      assert.strictEqual((yield* seoRow('faq', 'en'))?.draftTitle, 'Help')

      const published = yield* publishPageSeo({ pageKey: 'faq', locale: 'en' }, admin)
      assert.strictEqual(published.purgeTargets, 5)
      const page = yield* getPublicPage('faq', 'en')
      assert.strictEqual(page.seo.title, 'Help')
      assert.strictEqual(page.seo.description, 'Answers')
      assert.strictEqual(page.seo.image?.url, og.url)
      assert.strictEqual(page.seo.image?.width, 1200)
      // A closed locale shows the English page, SEO included.
      assert.strictEqual((yield* getPublicPage('faq', 'de')).seo.title, 'Help')

      // Clearing the OG image falls back to the default OG of the content locale, then `en`.
      yield* saveSettings({ legalName: null, sameAs: [], logoAssetId: null, contactRecipient: null, defaultOg: { en: fallback.id }, legalController: null }, admin)
      yield* savePageSeoDraft({ pageKey: 'faq', locale: 'en', title: null, description: null, ogAssetId: null }, admin)
      yield* publishPageSeo({ pageKey: 'faq', locale: 'en' }, admin)
      const cleared = yield* getPublicPage('faq', 'en')
      assert.strictEqual(cleared.seo.title, 'Frequently asked questions · VizCad')
      assert.strictEqual(cleared.seo.image?.url, fallback.url)
    })))

  it.effect('checks lengths, assets and control characters; a page without a row publishes nothing', () =>
    run(Effect.gen(function* () {
      assert.strictEqual(yield* tagOf(savePageSeoDraft({ pageKey: 'faq', locale: 'tr', title: 'x'.repeat(121), description: null, ogAssetId: null }, admin)), 'TextTooLong')
      assert.strictEqual(yield* tagOf(savePageSeoDraft({ pageKey: 'faq', locale: 'tr', title: null, description: 'x'.repeat(301), ogAssetId: null }, admin)), 'TextTooLong')
      assert.strictEqual(yield* tagOf(savePageSeoDraft({ pageKey: 'faq', locale: 'tr', title: null, description: null, ogAssetId: 'missing' }, admin)), 'AssetUnavailable')
      assert.strictEqual(yield* tagOf(savePageSeoDraft({ pageKey: 'faq', locale: 'tr', title: 'a\nb', description: null, ogAssetId: null }, admin)), 'ValidationError')
      assert.strictEqual((yield* publishPageSeo({ pageKey: 'faq', locale: 'tr' }, admin)).purgeTargets, 0)
    })))

  it.effect('listPages: live, missing keys, drafts and image URLs per page and locale', () =>
    run(Effect.gen(function* () {
      const og = yield* image(3)
      yield* savePageSeoDraft({ pageKey: 'landing', locale: 'tr', title: 'VizCad TR', description: null, ogAssetId: og.id }, admin)
      yield* saveTextDrafts({ drafts: [{ key: 'landing.hero.title', locale: 'tr', value: 'Başlık' }] }, admin)
      yield* setPageLive({ pageKey: 'faq', locale: 'tr', live: true }, admin)
      const list = yield* listPages()
      assert.deepStrictEqual(list.pages.map((p) => p.pageKey), ['landing', 'pricing', 'faq', 'contact'])
      const landing = list.pages[0]
      assert.strictEqual(landing?.path, '/')
      assert.strictEqual(landing?.locales.en.live, true)
      assert.strictEqual(landing?.locales.tr.live, false)
      assert.deepStrictEqual(landing?.locales.tr.draft, { title: 'VizCad TR', description: null, ogAssetId: og.id })
      assert.deepStrictEqual(landing?.locales.tr.seo, { title: null, description: null, ogAssetId: null })
      assert.strictEqual(landing?.locales.tr.textDrafts, 1)
      assert.deepStrictEqual(landing?.locales.tr.missing, [])
      assert.include(landing?.locales.de.missing ?? [], 'landing.hero.title')
      assert.strictEqual(landing?.defaults.title, 'VizCad · CAD file viewer and sharing for teams')
      assert.strictEqual(list.pages[2]?.locales.tr.live, true)
      assert.strictEqual(list.pages[3]?.defaults.title, 'Contact · VizCad')
      assert.strictEqual(list.images[og.id], og.url)
    })))
})

describe('getPublicPage', () => {
  it.effect('pricing carries the free plan limits from Entitlements; settings feed the organization', () =>
    run(Effect.gen(function* () {
      const logo = yield* image(4)
      yield* saveSettings(
        { legalName: 'VizCad Ltd.', sameAs: ['https://www.linkedin.com/company/vizcad', 'https://github.com/vizcad'], logoAssetId: logo.id, contactRecipient: null, defaultOg: {}, legalController: null },
        admin,
      )
      const page = yield* getPublicPage('pricing', 'en')
      assert.deepStrictEqual(page.plan, { storageBytes: 5 * 1024 ** 3, maxFileBytes: 100 * 1024 ** 2, seats: 25, guests: 100, trashRetentionDays: 30 })
      assert.deepStrictEqual(page.organization, { legalName: 'VizCad Ltd.', sameAs: ['https://www.linkedin.com/company/vizcad', 'https://github.com/vizcad'], logoUrl: logo.url })
      assert.strictEqual(page.seo.image, null)
      assert.isUndefined((yield* getPublicPage('faq', 'en')).plan)
      // Only the page's and the shared groups are resolved.
      assert.isUndefined(page.texts['faq.title'])
      assert.strictEqual(page.texts['shared.nav.signIn'], 'Sign in')
    })))

  it.effect('contact: CMS texts and SEO; a closed locale renders English, a live one its own texts and page_seo', () =>
    run(Effect.gen(function* () {
      const en = yield* getPublicPage('contact', 'en')
      assert.strictEqual(en.texts['contact.title'], 'Contact us')
      assert.strictEqual(en.texts['contact.error.messageTooLong'], 'Message can be at most {max} characters.')
      assert.deepStrictEqual(en.seo, { title: 'Contact · VizCad', description: en.texts['contact.meta.description'] ?? '', image: null })
      assert.isUndefined(en.texts['faq.title'])

      // Closed tr: English texts and SEO (§6.2), even though tr is complete in code.
      const closed = yield* getPublicPage('contact', 'tr')
      assert.strictEqual(closed.contentLocale, 'en')
      assert.strictEqual(closed.texts['contact.title'], 'Contact us')
      assert.deepStrictEqual(closed.livePages.contact, ['en'])

      yield* saveTextDrafts({ drafts: [{ key: 'contact.lead', locale: 'tr', value: 'Bize her konuda yaz.' }] }, admin)
      yield* publishTexts({ group: 'contact', locale: 'tr' }, admin)
      yield* savePageSeoDraft({ pageKey: 'contact', locale: 'tr', title: 'İletişim', description: null, ogAssetId: null }, admin)
      yield* publishPageSeo({ pageKey: 'contact', locale: 'tr' }, admin)
      yield* setPageLive({ pageKey: 'contact', locale: 'tr', live: true }, admin)
      const live = yield* getPublicPage('contact', 'tr')
      assert.strictEqual(live.contentLocale, 'tr')
      assert.deepStrictEqual(live.livePages.contact, ['en', 'tr'])
      assert.strictEqual(live.texts['contact.title'], 'Bize yaz')
      assert.strictEqual(live.texts['contact.lead'], 'Bize her konuda yaz.')
      assert.strictEqual(live.seo.title, 'İletişim')
      // An empty SEO field falls back to the page's meta text in that locale.
      assert.strictEqual(live.seo.description, live.texts['contact.meta.description'])
      assert.include((yield* sitemapPages).find((p) => p.pageKey === 'contact')?.live ?? [], 'tr')
    })))

  it.effect('llms summary: the English landing text, or the code default', () =>
    run(Effect.gen(function* () {
      assert.match(yield* llmsSummary, /^VizCad is a web app/)
      yield* saveTextDrafts({ drafts: [{ key: 'landing.llms.summary', locale: 'en', value: 'VizCad: CAD in the browser.' }] }, admin)
      yield* publishTexts({ group: 'landing', locale: 'en' }, admin)
      assert.strictEqual(yield* llmsSummary, 'VizCad: CAD in the browser.')
      assert.include(yield* queued, 'url:https://vizcad.test/llms.txt')
      const calls = yield* Ref.get(yield* CachePurges)
      assert.isAbove(calls.length, 0)
    })))
})
