import { assert, describe, it } from '@effect/vitest'
import { and, eq } from 'drizzle-orm'
import { Effect, Layer, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import * as schema from '../../db/schema'
import * as AppConfig from '../../services/AppConfig'
import { type Cache, CachePurges, memoryWith, type MemoryOptions } from '../../services/Cache'
import { Db } from '../../services/Db'
import * as DbMemory from '../../services/Db.memory'
import { caller, rows, seedUser, T0 } from '../../testing/fixtures'
import { getPublicPage } from './pagesPublic'
import { discardTextDrafts, listSiteTexts, publishTexts, saveTextDrafts, textChanges } from './siteTexts'

const layer = (cache: MemoryOptions) => Layer.mergeAll(DbMemory.memory, memoryWith(cache)).pipe(Layer.provideMerge(AppConfig.memory()))
const run = <A, E, R extends Db | CachePurges | Cache | AppConfig.AppConfig>(body: Effect.Effect<A, E, R>, cache: MemoryOptions = {}) =>
  TestClock.setTime(T0 * 1000).pipe(Effect.andThen(seedUser('ada')), Effect.andThen(body), Effect.provide(layer(cache)))

const admin = caller('ada')
const tagOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.flip, Effect.map((e) => e._tag))
const textRow = (key: string, locale: 'en' | 'tr' | 'de') =>
  Db.use((db) => db.use((d) => d.select().from(schema.siteTexts).where(and(eq(schema.siteTexts.key, key), eq(schema.siteTexts.locale, locale))).limit(1))).pipe(Effect.map((r) => r[0]))
const queued = rows('cachePurges').pipe(Effect.map((r) => [...new Set(r.map((x) => `${x.kind}:${x.target}`))].sort()))
const SITE = 'https://vizcad.test'

describe('saveTextDrafts', () => {
  it.effect('writes drafts only: the live page keeps its text', () =>
    run(Effect.gen(function* () {
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: '  Fiyatlar  ' }] }, admin)
      const row = yield* textRow('pricing.title', 'tr')
      assert.strictEqual(row?.draftValue, 'Fiyatlar')
      assert.strictEqual(row?.value, null)
      const page = yield* getPublicPage('pricing', 'tr')
      // tr is closed: the English fallback renders; nothing published either way.
      assert.strictEqual(page.texts['pricing.title'], 'Pricing')
      assert.deepStrictEqual(yield* queued, [])
    })))

  it.effect('refuses unknown keys, over-long values and other parameters than English', () =>
    run(Effect.gen(function* () {
      assert.strictEqual(yield* tagOf(saveTextDrafts({ drafts: [{ key: 'pricing.nope', locale: 'tr', value: 'x' }] }, admin)), 'UnknownTextKey')
      assert.strictEqual(yield* tagOf(saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: 'x'.repeat(61) }] }, admin)), 'TextTooLong')
      assert.strictEqual(yield* tagOf(saveTextDrafts({ drafts: [{ key: 'pricing.free.storage', locale: 'tr', value: 'depolama' }] }, admin)), 'PlaceholderMismatch')
      assert.strictEqual(yield* tagOf(saveTextDrafts({ drafts: [{ key: 'pricing.free.storage', locale: 'tr', value: '{storage} {x}' }] }, admin)), 'PlaceholderMismatch')
      assert.strictEqual(yield* tagOf(saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: 'a\u0000b' }] }, admin)), 'ValidationError')
      // One bad entry: nothing of the batch is written.
      assert.strictEqual(
        yield* tagOf(saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: 'Fiyat' }, { key: 'nope', locale: 'tr', value: 'x' }] }, admin)),
        'UnknownTextKey',
      )
      assert.strictEqual(yield* textRow('pricing.title', 'tr'), undefined)
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.free.storage', locale: 'tr', value: 'Alan başına {storage}' }] }, admin)
      assert.strictEqual((yield* textRow('pricing.free.storage', 'tr'))?.draftValue, 'Alan başına {storage}')
    })))

  it.effect('null drops a draft; a row left with nothing goes', () =>
    run(Effect.gen(function* () {
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: 'Fiyatlar' }] }, admin)
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: null }] }, admin)
      assert.strictEqual(yield* textRow('pricing.title', 'tr'), undefined)
    })))
})

describe('publishTexts', () => {
  it.effect('refuses to empty a required key without a code translation in a live locale (TranslationIncomplete)', () =>
    run(Effect.gen(function* () {
      const db = yield* Db
      yield* saveTextDrafts({ drafts: [{ key: 'shared.nav.signIn', locale: 'de', value: 'Anmelden' }] }, admin)
      yield* publishTexts({ group: 'shared', locale: 'de' }, admin)
      yield* db.use((d) => d.insert(schema.pageSeo).values({ pageKey: 'pricing', locale: 'de', live: true, updatedAt: new Date(T0 * 1000) }))
      yield* saveTextDrafts({ drafts: [{ key: 'shared.nav.signIn', locale: 'de', value: '' }] }, admin)
      assert.strictEqual(yield* tagOf(publishTexts({ group: 'shared', locale: 'de' }, admin)), 'TranslationIncomplete')
      assert.strictEqual((yield* textRow('shared.nav.signIn', 'de'))?.value, 'Anmelden')
      // Closed again, the reset is allowed (the page shows English with canonical en anyway).
      yield* db.use((d) => d.update(schema.pageSeo).set({ live: false }).where(and(eq(schema.pageSeo.pageKey, 'pricing'), eq(schema.pageSeo.locale, 'de'))))
      yield* publishTexts({ group: 'shared', locale: 'de' }, admin)
      assert.strictEqual(yield* textRow('shared.nav.signIn', 'de'), undefined)
    })),
  )

  it.effect('publishes a tr text: /tr/pricing changes once tr is live, en does not; purges /tr/pricing only', () =>
    run(Effect.gen(function* () {
      yield* Db.use((db) => db.use((d) => d.insert(schema.pageSeo).values({ pageKey: 'pricing', locale: 'tr', live: true, updatedAt: new Date(T0 * 1000) })))
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: 'Fiyatlar' }] }, admin)
      const result = yield* publishTexts({ group: 'pricing', locale: 'tr' }, admin)
      assert.strictEqual(result.published, 1)
      assert.strictEqual(result.host, false)
      const row = yield* textRow('pricing.title', 'tr')
      assert.strictEqual(row?.value, 'Fiyatlar')
      assert.strictEqual(row?.draftValue, null)
      assert.strictEqual(row?.publishedAt?.getTime(), T0 * 1000)
      assert.strictEqual((yield* getPublicPage('pricing', 'tr')).texts['pricing.title'], 'Fiyatlar')
      assert.strictEqual((yield* getPublicPage('pricing', 'en')).texts['pricing.title'], 'Pricing')
      // Queued now and +60 s; the immediate drain sent the due one.
      const calls = yield* Ref.get(yield* CachePurges)
      assert.deepStrictEqual(calls, [{ kind: 'url', urls: [`${SITE}/tr/pricing`] }])
    })))

  it.effect('English purges the page in every locale (closed locales show English); shared texts purge the host', () =>
    run(Effect.gen(function* () {
      yield* saveTextDrafts({ drafts: [{ key: 'faq.title', locale: 'en', value: 'Questions' }, { key: 'shared.nav.signIn', locale: 'en', value: 'Log in' }] }, admin)
      yield* publishTexts({ group: 'faq', locale: 'en' }, admin)
      assert.deepStrictEqual(yield* queued, ['url:https://vizcad.test/de/faq', 'url:https://vizcad.test/es/faq', 'url:https://vizcad.test/faq', 'url:https://vizcad.test/fr/faq', 'url:https://vizcad.test/tr/faq'])
      // The shared draft stayed a draft: publishing a group touches that group only.
      assert.strictEqual((yield* textRow('shared.nav.signIn', 'en'))?.value, null)
      const shared = yield* publishTexts({ group: 'shared', locale: 'en' }, admin)
      assert.strictEqual(shared.host, true)
      assert.include(yield* queued, 'host:vizcad.test')
      assert.strictEqual((yield* getPublicPage('faq', 'de')).texts['shared.nav.signIn'], 'Log in')
    })))

  it.effect('publishes only the drafted keys of a large group (contact); other rows of the group stay as they are', () =>
    run(Effect.gen(function* () {
      yield* saveTextDrafts({ drafts: [{ key: 'contact.title', locale: 'tr', value: 'Yaz bize' }] }, admin)
      yield* publishTexts({ group: 'contact', locale: 'tr' }, admin)
      yield* saveTextDrafts({ drafts: [{ key: 'contact.lead', locale: 'tr', value: 'Sorular için yaz.' }, { key: 'contact.error.nameTooLong', locale: 'tr', value: 'Ad en çok {max} karakter.' }] }, admin)
      const result = yield* publishTexts({ group: 'contact', locale: 'tr' }, admin)
      assert.strictEqual(result.published, 2)
      assert.strictEqual((yield* textRow('contact.title', 'tr'))?.value, 'Yaz bize')
      assert.strictEqual((yield* textRow('contact.title', 'tr'))?.publishedAt?.getTime(), T0 * 1000)
      assert.strictEqual((yield* textRow('contact.lead', 'tr'))?.value, 'Sorular için yaz.')
      assert.strictEqual((yield* textRow('contact.error.nameTooLong', 'tr'))?.draftValue, null)
      // A closed locale: only its own URL is purged.
      assert.include(yield* queued, 'url:https://vizcad.test/tr/contact')
    })))

  it.effect('an empty draft resets a plain key to its default and hides a FAQ item', () =>
    run(Effect.gen(function* () {
      yield* saveTextDrafts({ drafts: [{ key: 'faq.title', locale: 'en', value: 'Questions' }] }, admin)
      yield* publishTexts({ group: 'faq', locale: 'en' }, admin)
      yield* saveTextDrafts({ drafts: [{ key: 'faq.title', locale: 'en', value: '' }, { key: 'faq.what.q', locale: 'en', value: '' }] }, admin)
      yield* publishTexts({ group: 'faq', locale: 'en' }, admin)
      assert.strictEqual(yield* textRow('faq.title', 'en'), undefined)
      assert.strictEqual((yield* textRow('faq.what.q', 'en'))?.value, '')
      const page = yield* getPublicPage('faq', 'en')
      assert.strictEqual(page.texts['faq.title'], 'Frequently asked questions')
      assert.strictEqual(page.texts['faq.what.q'], '')
    })))

  it.effect('nothing to publish is a no-op; without purge config publishing writes nothing (CacheError)', () =>
    Effect.gen(function* () {
      yield* run(Effect.gen(function* () {
        const result = yield* publishTexts({ group: 'pricing', locale: 'tr' }, admin)
        assert.strictEqual(result.published, 0)
      }))
      yield* run(Effect.gen(function* () {
        yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'en', value: 'Plans' }] }, admin)
        assert.strictEqual(yield* tagOf(publishTexts({ group: 'pricing', locale: 'en' }, admin)), 'CacheError')
        assert.strictEqual((yield* textRow('pricing.title', 'en'))?.value, null)
        assert.deepStrictEqual(yield* queued, [])
      }), { configured: false })
    }))

  it('maps groups to purge changes', () => {
    assert.deepStrictEqual(textChanges('shared', 'tr'), [{ kind: 'sharedTexts' }])
    assert.strictEqual(textChanges('pricing', 'en').length, 5)
    assert.deepStrictEqual(textChanges('landing', 'de'), [{ kind: 'pageTexts', pageKey: 'landing', locale: 'de', liveChanged: false }])
    assert.deepStrictEqual(textChanges('blog', 'en'), [{ kind: 'pageTexts', pageKey: 'blog', locale: 'en', liveChanged: false }])
  })
})

describe('discardTextDrafts and listSiteTexts', () => {
  it.effect('discard drops the group drafts in the locale; live values stay', () =>
    run(Effect.gen(function* () {
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: 'Fiyatlar' }] }, admin)
      yield* publishTexts({ group: 'pricing', locale: 'tr' }, admin)
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'tr', value: 'Planlar' }, { key: 'pricing.lead', locale: 'tr', value: 'Yeni' }, { key: 'faq.title', locale: 'tr', value: 'Sorular' }] }, admin)
      yield* discardTextDrafts({ group: 'pricing', locale: 'tr' })
      const title = yield* textRow('pricing.title', 'tr')
      assert.strictEqual(title?.value, 'Fiyatlar')
      assert.strictEqual(title?.draftValue, null)
      assert.strictEqual(yield* textRow('pricing.lead', 'tr'), undefined)
      assert.strictEqual((yield* textRow('faq.title', 'tr'))?.draftValue, 'Sorular')
    })))

  it.effect('lists English beside the locale, drafts, missing and stale rows', () =>
    run(Effect.gen(function* () {
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'de', value: 'Preise' }] }, admin)
      yield* publishTexts({ group: 'pricing', locale: 'de' }, admin)
      yield* TestClock.adjust('10 seconds')
      yield* saveTextDrafts({ drafts: [{ key: 'pricing.title', locale: 'en', value: 'Plans' }, { key: 'pricing.lead', locale: 'de', value: 'Jeder …' }] }, admin)
      yield* publishTexts({ group: 'pricing', locale: 'en' }, admin)
      const list = yield* listSiteTexts({ locale: 'de', group: 'pricing' })
      const title = list.rows.find((r) => r.key === 'pricing.title')
      assert.strictEqual(title?.english, 'Plans')
      assert.strictEqual(title?.live, 'Preise')
      assert.strictEqual(title?.stale, true)
      assert.strictEqual(title?.missing, false)
      const lead = list.rows.find((r) => r.key === 'pricing.lead')
      assert.strictEqual(lead?.draft, 'Jeder …')
      assert.strictEqual(lead?.missing, true)
      assert.deepStrictEqual(list.rows.find((r) => r.key === 'pricing.free.storage')?.placeholders, ['storage'])
      assert.isTrue(list.rows.every((r) => r.group === 'pricing'))
      const tr = yield* listSiteTexts({ locale: 'tr' })
      assert.isTrue(tr.rows.every((r) => !r.missing))
      assert.strictEqual(tr.rows.find((r) => r.key === 'pricing.title')?.code, 'Fiyatlandırma')
    })))
})
