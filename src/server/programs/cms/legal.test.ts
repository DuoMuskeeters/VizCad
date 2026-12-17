import { assert, describe, it } from '@effect/vitest'
import { eq, sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import type { Locale } from '#/i18n/locales'
import type { LegalKind } from '#/shared/legalTypes'
import * as schema from '../../db/schema'
import * as AppConfig from '../../services/AppConfig'
import { type Cache, CachePurges, memoryWith, type MemoryOptions } from '../../services/Cache'
import { Db } from '../../services/Db'
import * as DbMemory from '../../services/Db.memory'
import * as Storage from '../../services/Storage'
import { caller, rows, seedUser, T0 } from '../../testing/fixtures'
import { recordSignupAcceptances } from '../legalAcceptances'
import { createLegalDraft, discardLegalDraft, listLegal, previewLegal, publishLegal, saveLegalDraft } from './legal'
import { getLegalDocument } from './legalPublic'
import { llmsTxt, sitemapIndexXml, sitemapXml } from './public'
import { saveSettings } from './settings'

type R = Db | CachePurges | Cache | Storage.Storage | Storage.MemoryStorageControl | AppConfig.AppConfig
const layer = (cache: MemoryOptions) => Layer.mergeAll(DbMemory.memory, memoryWith(cache), Storage.memory).pipe(Layer.provideMerge(AppConfig.memory()))
const run = <A, E>(body: Effect.Effect<A, E, R>, cache: MemoryOptions = {}) =>
  TestClock.setTime(T0 * 1000).pipe(Effect.andThen(seedUser('ada')), Effect.andThen(body), Effect.provide(layer(cache)))

const admin = caller('ada')
const DAY = 86_400
const tagOf = <A, E extends { readonly _tag: string }, Q>(effect: Effect.Effect<A, E, Q>) => effect.pipe(Effect.flip, Effect.map((e) => e._tag))
const reasonOf = <A, E extends { readonly _tag: string }, Q>(effect: Effect.Effect<A, E, Q>) =>
  effect.pipe(Effect.flip, Effect.map((e) => `${e._tag}${'reason' in e ? `:${String(e.reason)}` : ''}`))
const queued = rows('cachePurges').pipe(Effect.map((r) => [...new Set(r.map((x) => x.target))].sort()))
const resetQueue = Db.use((db) => db.use((d) => d.delete(schema.cachePurges)))
const docRow = (id: string) => Db.use((db) => db.use((d) => d.select().from(schema.legalDocuments).where(eq(schema.legalDocuments.id, id)))).pipe(Effect.map((r) => r[0]))

const controller = { name: 'VizCad Ltd', address: '1 Example Street\nIstanbul', email: 'privacy@viz-cad.com' }
const setController = saveSettings({ legalName: null, sameAs: [], logoAssetId: null, contactRecipient: null, defaultOg: {}, legalController: controller }, admin)

/** A reviewed text: the seed without its DRAFT notice and open items (what the owner does after legal review). */
const reviewed = (markdown: string) =>
  markdown
    .split('\n')
    .filter((line) => !line.startsWith('> **') && !line.includes('[[') )
    .join('\n')

/** Draft → reviewed text → saved, ready to publish. */
const readyDraft = (kind: LegalKind, locale: Locale, edit: (md: string) => string = reviewed, effectiveAt = T0) =>
  Effect.gen(function* () {
    const draft = yield* createLegalDraft({ kind, locale }, admin)
    return yield* saveLegalDraft({ id: draft.id, title: draft.title, contentMd: edit(draft.contentMd), changeSummary: null, effectiveAt })
  })

describe('legal drafts (docs/12 §8.2, 6e)', () => {
  it.effect('the first version starts from the seed DRAFT; one draft per document; kvkk only in tr', () =>
    run(Effect.gen(function* () {
      const draft = yield* createLegalDraft({ kind: 'terms', locale: 'en' }, admin)
      assert.strictEqual(draft.version, 1)
      assert.strictEqual(draft.title, 'Terms of Service')
      assert.isTrue(draft.marked)
      assert.isFalse(draft.needsController)
      assert.strictEqual(draft.effectiveAt % DAY, 0)
      const again = yield* createLegalDraft({ kind: 'terms', locale: 'en' }, admin)
      assert.strictEqual(again.id, draft.id)
      assert.strictEqual(yield* tagOf(createLegalDraft({ kind: 'kvkk', locale: 'en' }, admin)), 'LegalUnavailable')
      const kvkk = yield* createLegalDraft({ kind: 'kvkk', locale: 'tr' }, admin)
      assert.isTrue(kvkk.needsController)
      const list = yield* listLegal()
      assert.strictEqual(list.docs.length, 4 * 5 + 1)
      assert.isFalse(list.controllerSet)
      assert.strictEqual(list.docs.find((d) => d.kind === 'terms' && d.locale === 'en')?.draft?.id, draft.id)
      // A draft is not public.
      assert.strictEqual(yield* tagOf(getLegalDocument({ kind: 'terms', locale: 'en' })), 'LegalUnavailable')
    })))

  it.effect('save checks the limits; a draft can be discarded', () =>
    run(Effect.gen(function* () {
      const draft = yield* createLegalDraft({ kind: 'cookies', locale: 'en' }, admin)
      const base = { id: draft.id, title: 'Cookies', contentMd: 'Text', changeSummary: null, effectiveAt: T0 }
      assert.strictEqual(yield* tagOf(saveLegalDraft({ ...base, contentMd: 'x'.repeat(20 * 1024 + 1) })), 'TextTooLong')
      assert.strictEqual(yield* tagOf(saveLegalDraft({ ...base, title: 'x'.repeat(161) })), 'TextTooLong')
      assert.strictEqual(yield* tagOf(saveLegalDraft({ ...base, title: 'a\nb' })), 'ValidationError')
      assert.strictEqual(yield* tagOf(saveLegalDraft({ ...base, effectiveAt: 0 })), 'ValidationError')
      const saved = yield* saveLegalDraft({ ...base, changeSummary: '  First  ' })
      assert.strictEqual(saved.changeSummary, 'First')
      assert.isFalse(saved.marked)
      assert.strictEqual((yield* docRow(draft.id))?.contentMd, 'Text')
      yield* discardLegalDraft({ id: draft.id })
      assert.isUndefined(yield* docRow(draft.id))
      assert.strictEqual(yield* tagOf(saveLegalDraft(base)), 'LegalUnavailable')
    })))
})

describe('publishLegal', () => {
  it.effect('refuses an effective date in the future (the highest version is the one in force)', () =>
    run(Effect.gen(function* () {
      const draft = yield* readyDraft('terms', 'en', reviewed, T0 + 3 * DAY)
      const blocked = yield* publishLegal({ id: draft.id }).pipe(Effect.flip)
      assert.strictEqual(blocked._tag, 'PublishBlocked')
      yield* TestClock.adjust(`${3 * DAY} seconds`)
      assert.strictEqual((yield* publishLegal({ id: draft.id })).version, 1)
    })),
  )

  it.effect('refuses the DRAFT notice and open items, then publishes the reviewed text with its purges', () =>
    run(Effect.gen(function* () {
      const draft = yield* createLegalDraft({ kind: 'terms', locale: 'en' }, admin)
      assert.strictEqual(yield* reasonOf(publishLegal({ id: draft.id })), 'PublishBlocked:draft-marker')
      // The notice removed, an open item left: still refused.
      yield* saveLegalDraft({ id: draft.id, title: draft.title, contentMd: draft.contentMd.replace(/^> .*$/m, ''), changeSummary: null, effectiveAt: T0 })
      assert.strictEqual(yield* reasonOf(publishLegal({ id: draft.id })), 'PublishBlocked:draft-marker')
      assert.deepStrictEqual(yield* queued, [])

      yield* saveLegalDraft({ id: draft.id, title: draft.title, contentMd: reviewed(draft.contentMd), changeSummary: null, effectiveAt: T0 })
      const published = yield* publishLegal({ id: draft.id })
      assert.strictEqual(published.path, '/legal/terms')
      assert.strictEqual(published.version, 1)
      const row = yield* docRow(draft.id)
      assert.isNotNull(row?.publishedAt)
      assert.include(row?.contentHtml ?? '', '<h2 id="1-the-service">')
      const targets = yield* queued
      // First English version: every legal page of every locale (their document lists), the sitemaps, llms.txt.
      for (const path of ['/legal/terms', '/legal/privacy', '/tr/legal/kvkk', '/de/legal/terms', '/sitemaps/en.xml', '/sitemaps/fr.xml', '/sitemap.xml', '/llms.txt'])
        assert.include(targets, `https://vizcad.test${path}`)
    })))

  it.effect('privacy and kvkk need the data controller (PublishBlocked), and get it filled in at publish', () =>
    run(Effect.gen(function* () {
      const privacy = yield* readyDraft('privacy', 'en')
      assert.isTrue(privacy.needsController)
      assert.strictEqual(yield* reasonOf(publishLegal({ id: privacy.id })), 'PublishBlocked:no-controller')
      const kvkk = yield* readyDraft('kvkk', 'tr')
      assert.strictEqual(yield* reasonOf(publishLegal({ id: kvkk.id })), 'PublishBlocked:no-controller')
      // Any other text that names the controller is held back the same way.
      const terms = yield* readyDraft('terms', 'en', (md) => `${reviewed(md)}\n\nContact: {{controller.email}}`)
      assert.strictEqual(yield* reasonOf(publishLegal({ id: terms.id })), 'PublishBlocked:no-controller')
      assert.isNull((yield* docRow(privacy.id))?.publishedAt ?? null)

      yield* setController
      assert.isTrue((yield* listLegal()).controllerSet)
      const preview = yield* previewLegal({ id: privacy.id })
      assert.isTrue(preview.controllerFilled)
      assert.include(preview.contentHtml, 'VizCad Ltd')
      assert.isTrue(preview.toc.length > 5)
      yield* publishLegal({ id: privacy.id })
      yield* publishLegal({ id: kvkk.id })
      const row = yield* docRow(privacy.id)
      assert.notInclude(row?.contentMd ?? '', '{{controller')
      assert.include(row?.contentMd ?? '', '**VizCad Ltd**, 1 Example Street, Istanbul')
      assert.include(row?.contentHtml ?? '', 'privacy@viz-cad.com')
      const page = yield* getLegalDocument({ kind: 'kvkk', locale: 'tr' })
      assert.include(page.contentHtml, 'VizCad Ltd')
    })))

  it.effect('without purge config: CacheError and the draft stays a draft', () =>
    run(Effect.gen(function* () {
      const draft = yield* readyDraft('terms', 'en')
      assert.strictEqual(yield* tagOf(publishLegal({ id: draft.id })), 'CacheError')
      assert.isNull((yield* docRow(draft.id))?.publishedAt ?? null)
      assert.deepStrictEqual(yield* queued, [])
    }), { configured: false }))
})

describe('published versions are immutable (docs/12 §1.3)', () => {
  it.effect('save, discard and publish of a published version are refused; the triggers refuse raw writes too', () =>
    run(Effect.gen(function* () {
      const draft = yield* readyDraft('terms', 'en')
      yield* publishLegal({ id: draft.id })
      const base = { id: draft.id, title: 'Changed', contentMd: 'Changed', changeSummary: null, effectiveAt: T0 }
      assert.strictEqual(yield* tagOf(saveLegalDraft(base)), 'LegalImmutable')
      assert.strictEqual(yield* tagOf(discardLegalDraft({ id: draft.id })), 'LegalImmutable')
      assert.strictEqual(yield* tagOf(publishLegal({ id: draft.id })), 'LegalImmutable')
      assert.strictEqual(yield* tagOf(previewLegal({ id: draft.id })), 'LegalImmutable')
      const db = yield* Db
      const update = yield* db.use((d) => d.run(sql`UPDATE legal_documents SET contentMd = 'x' WHERE id = ${draft.id}`)).pipe(Effect.flip)
      assert.strictEqual(update._tag, 'DbError')
      const remove = yield* db.use((d) => d.run(sql`DELETE FROM legal_documents WHERE id = ${draft.id}`)).pipe(Effect.flip)
      assert.strictEqual(remove._tag, 'DbError')
      const row = yield* docRow(draft.id)
      assert.notStrictEqual(row?.title, 'Changed')
      assert.notStrictEqual(row?.contentMd, 'x')
    })))

  it.effect('a new text is a new version: copied from the published one; the old one stays readable at /v/1', () =>
    run(Effect.gen(function* () {
      const first = yield* readyDraft('terms', 'en')
      yield* publishLegal({ id: first.id })
      yield* TestClock.adjust(`${2 * DAY} seconds`)
      const second = yield* createLegalDraft({ kind: 'terms', locale: 'en' }, admin)
      assert.strictEqual(second.version, 2)
      assert.isFalse(second.marked)
      assert.strictEqual(second.contentMd, (yield* docRow(first.id))?.contentMd)
      // An effective date before the previous version's is refused.
      yield* saveLegalDraft({ id: second.id, title: 'Terms of Service', contentMd: `${second.contentMd}\n\n## 14. New clause\n\nAdded.`, changeSummary: 'Clause 14', effectiveAt: T0 - DAY })
      assert.strictEqual(yield* reasonOf(publishLegal({ id: second.id })), 'PublishBlocked:invalid-fields')
      yield* saveLegalDraft({ id: second.id, title: 'Terms of Service', contentMd: `${second.contentMd}\n\n## 14. New clause\n\nAdded.`, changeSummary: 'Clause 14', effectiveAt: T0 + 2 * DAY })
      yield* resetQueue
      yield* publishLegal({ id: second.id })
      // Not the first version: the document in every locale (English fallback) and the en sitemap; no other document.
      const targets = yield* queued
      assert.include(targets, 'https://vizcad.test/de/legal/terms')
      assert.notInclude(targets, 'https://vizcad.test/legal/privacy')
      assert.notInclude(targets, 'https://vizcad.test/sitemaps/tr.xml')

      const page = yield* getLegalDocument({ kind: 'terms', locale: 'en' })
      assert.strictEqual(page.version, 2)
      assert.strictEqual(page.changeSummary, 'Clause 14')
      assert.strictEqual(page.effectiveAt, T0 + 2 * DAY)
      assert.deepStrictEqual(page.versions.map((v) => v.version), [2, 1])
      assert.include(page.contentHtml, 'New clause')
      assert.deepStrictEqual(page.alternates, { en: '/legal/terms' })
      assert.deepStrictEqual(page.documents, ['terms'])
      const old = yield* getLegalDocument({ kind: 'terms', locale: 'en', version: 1 })
      assert.isTrue(old.archived)
      assert.notInclude(old.contentHtml, 'New clause')
      assert.deepStrictEqual(old.alternates, {})
      assert.strictEqual(yield* tagOf(getLegalDocument({ kind: 'terms', locale: 'en', version: 3 })), 'LegalUnavailable')
    })))
})

describe('getLegalDocument (public)', () => {
  it.effect('a locale without its own version shows English (canonical en); own versions get hreflang; kvkk is tr only', () =>
    run(Effect.gen(function* () {
      const en = yield* readyDraft('terms', 'en')
      yield* publishLegal({ id: en.id })
      const de = yield* getLegalDocument({ kind: 'terms', locale: 'de' })
      assert.strictEqual(de.contentLocale, 'en')
      assert.strictEqual(de.locale, 'de')
      assert.deepStrictEqual(de.alternates, { en: '/legal/terms' })
      assert.deepStrictEqual(de.documents, ['terms'])
      // No fallback for an archive page.
      assert.strictEqual(yield* tagOf(getLegalDocument({ kind: 'terms', locale: 'de', version: 1 })), 'LegalUnavailable')

      const tr = yield* readyDraft('terms', 'tr')
      yield* resetQueue
      yield* publishLegal({ id: tr.id })
      // First tr version: the tr legal pages, the document in every locale (hreflang), every sitemap.
      const targets = yield* queued
      for (const path of ['/tr/legal/terms', '/tr/legal/privacy', '/legal/terms', '/fr/legal/terms', '/sitemaps/de.xml']) assert.include(targets, `https://vizcad.test${path}`)
      assert.notInclude(targets, 'https://vizcad.test/de/legal/privacy')
      const trPage = yield* getLegalDocument({ kind: 'terms', locale: 'tr' })
      assert.strictEqual(trPage.contentLocale, 'tr')
      assert.strictEqual(trPage.title, 'Kullanım Şartları')
      assert.deepStrictEqual(trPage.alternates, { en: '/legal/terms', tr: '/tr/legal/terms' })
      assert.deepStrictEqual((yield* getLegalDocument({ kind: 'terms', locale: 'en' })).alternates, { en: '/legal/terms', tr: '/tr/legal/terms' })

      assert.strictEqual(yield* tagOf(getLegalDocument({ kind: 'kvkk', locale: 'en' })), 'LegalUnavailable')
      assert.strictEqual(yield* tagOf(getLegalDocument({ kind: 'kvkk', locale: 'tr' })), 'LegalUnavailable')
      assert.strictEqual(yield* tagOf(getLegalDocument({ kind: 'privacy', locale: 'en' })), 'LegalUnavailable')
    })))

  it.effect('sitemaps and llms.txt list published legal pages (own versions only, never archive pages)', () =>
    run(Effect.gen(function* () {
      assert.notInclude(yield* sitemapXml('en'), '/legal/')
      const en = yield* readyDraft('terms', 'en')
      yield* publishLegal({ id: en.id })
      const tr = yield* readyDraft('cookies', 'tr')
      yield* publishLegal({ id: tr.id })
      const enXml = yield* sitemapXml('en')
      assert.include(enXml, '<loc>https://vizcad.test/legal/terms</loc>')
      assert.notInclude(enXml, '/legal/cookies')
      // tr has a sitemap now (its own legal page), listing only its own version.
      assert.include(yield* sitemapIndexXml, 'https://vizcad.test/sitemaps/tr.xml')
      const trXml = yield* sitemapXml('tr')
      assert.include(trXml, '<loc>https://vizcad.test/tr/legal/cookies</loc>')
      assert.notInclude(trXml, '/tr/legal/terms')
      assert.notInclude(trXml, '/v/')
      assert.strictEqual(yield* tagOf(sitemapXml('de')), 'ResourceUnavailable')
      const llms = yield* llmsTxt
      assert.include(llms, 'https://vizcad.test/legal/terms')
      assert.notInclude(llms, '/legal/cookies')
    })))
})

describe('recordSignupAcceptances (docs/12 §8.3)', () => {
  it.effect('one row per document in force, in the sign-up locale or English; idempotent', () =>
    run(Effect.gen(function* () {
      yield* seedUser('bob')
      yield* seedUser('cem')
      assert.deepStrictEqual(yield* recordSignupAcceptances({ userId: 'bob', locale: 'en' }), [])
      assert.deepStrictEqual(yield* rows('legalAcceptances'), [])

      const terms = yield* readyDraft('terms', 'en')
      yield* publishLegal({ id: terms.id })
      // Only terms is in force (privacy waits for the controller, Q9): one row.
      const one = yield* recordSignupAcceptances({ userId: 'bob', locale: 'tr' })
      assert.deepStrictEqual(one, [{ kind: 'terms', version: 1, locale: 'en' }])
      yield* recordSignupAcceptances({ userId: 'bob', locale: 'tr' })
      assert.strictEqual((yield* rows('legalAcceptances')).length, 1)

      yield* setController
      const trTerms = yield* readyDraft('terms', 'tr')
      yield* publishLegal({ id: trTerms.id })
      const privacy = yield* readyDraft('privacy', 'en')
      yield* publishLegal({ id: privacy.id })
      const two = yield* recordSignupAcceptances({ userId: 'cem', locale: 'tr' })
      assert.deepStrictEqual(two, [{ kind: 'terms', version: 1, locale: 'tr' }, { kind: 'privacy', version: 1, locale: 'en' }])
      const cem = (yield* rows('legalAcceptances')).filter((r) => r.userId === 'cem')
      assert.strictEqual(cem.length, 2)
      assert.isTrue(cem.every((r) => r.acceptedAt.getTime() === T0 * 1000))
    })))
})
