import { describe, expect, it } from 'vitest'
import type { LegalDocumentView } from '#/shared/legalTypes'
import { legalHead } from './head'

const doc = (over: Partial<LegalDocumentView>): LegalDocumentView => ({
  kind: 'terms',
  locale: 'en',
  contentLocale: 'en',
  version: 2,
  title: 'Terms of Service',
  description: 'The terms.',
  contentHtml: '',
  toc: [],
  effectiveAt: 0,
  publishedAt: 0,
  changeSummary: null,
  versions: [],
  alternates: { en: '/legal/terms', tr: '/tr/legal/terms' },
  documents: ['terms'],
  archived: false,
  ...over,
})

const ORIGIN = 'https://viz-cad.com'
const links = (head: ReturnType<typeof legalHead>) => head.links.map((l) => `${l.rel}${l.hrefLang ? `:${l.hrefLang}` : ''} ${l.href}`)
const robots = (head: ReturnType<typeof legalHead>) => head.meta.find((m) => 'name' in m && m.name === 'robots')

describe('legal page head (docs/12 §8.2, §6.2)', () => {
  it('current version: canonical itself, hreflang over the locales with their own text', () => {
    const head = legalHead(ORIGIN, doc({ locale: 'tr', contentLocale: 'tr' }), '/tr/legal/terms')
    expect(links(head)).toEqual([
      `canonical ${ORIGIN}/tr/legal/terms`,
      `alternate:en ${ORIGIN}/legal/terms`,
      `alternate:tr ${ORIGIN}/tr/legal/terms`,
      `alternate:x-default ${ORIGIN}/legal/terms`,
    ])
    expect(robots(head)).toBeUndefined()
  })

  it('English fallback: canonical is the English page, no hreflang', () => {
    const head = legalHead(ORIGIN, doc({ locale: 'de', contentLocale: 'en' }), '/de/legal/terms')
    expect(links(head)).toEqual([`canonical ${ORIGIN}/legal/terms`])
  })

  it('kvkk (Turkish only) and a text not yet in English: canonical itself, no hreflang', () => {
    const kvkk = legalHead(ORIGIN, doc({ kind: 'kvkk', locale: 'tr', contentLocale: 'tr', alternates: { tr: '/tr/legal/kvkk' } }), '/tr/legal/kvkk')
    expect(links(kvkk)).toEqual([`canonical ${ORIGIN}/tr/legal/kvkk`])
    const trOnly = legalHead(ORIGIN, doc({ locale: 'tr', contentLocale: 'tr', alternates: { tr: '/tr/legal/terms' } }), '/tr/legal/terms')
    expect(links(trOnly)).toEqual([`canonical ${ORIGIN}/tr/legal/terms`])
  })

  it('archived version: noindex, canonical itself, no hreflang, version in the title', () => {
    const head = legalHead(ORIGIN, doc({ version: 1, archived: true, alternates: {} }), '/legal/terms/v/1')
    expect(links(head)).toEqual([`canonical ${ORIGIN}/legal/terms/v/1`])
    expect(robots(head)).toEqual({ name: 'robots', content: 'noindex, nofollow' })
    expect(head.meta[0]).toEqual({ title: 'Terms of Service (v1) · VizCad' })
  })
})
