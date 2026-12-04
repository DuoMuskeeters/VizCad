import { describe, expect, it, vi } from 'vitest'
import { resolveTexts, textLookup } from '#/i18n/marketing'
import type { PublicPage } from '#/shared/pageTypes'

vi.mock('cloudflare:workers', () => ({ env: {} }))

const { marketingHead, planBytes, visibleFaq } = await import('./pageData')

const ORIGIN = 'https://vizcad.test'
const page = (over: Partial<PublicPage> = {}): PublicPage => ({
  pageKey: 'faq',
  locale: 'en',
  contentLocale: 'en',
  livePages: { landing: ['en'], pricing: ['en'], faq: ['en', 'tr'], contact: ['en'] },
  texts: resolveTexts(['faq', 'shared'], 'en', []),
  seo: { title: 'FAQ', description: 'Answers', image: { url: '/api/cms/asset/og.png', width: 1200, height: 630, alt: '' } },
  organization: { legalName: 'VizCad Ltd.', sameAs: ['https://github.com/vizcad'], logoUrl: null },
  ...over,
})

const linkOf = (head: ReturnType<typeof marketingHead>, rel: string) => head.links.filter((link) => link.rel === rel)
const metaOf = (head: ReturnType<typeof marketingHead>, key: string) =>
  head.meta.find((meta) => ('property' in meta && meta.property === key) || ('name' in meta && meta.name === key))
const jsonLdTypes = (head: ReturnType<typeof marketingHead>) => head.scripts.map((script) => (JSON.parse(script.children) as { '@type': string })['@type'])

describe('marketingHead (docs/12 §6)', () => {
  it('a live locale: canonical to itself, hreflang for live locales and x-default, absolute og:image', () => {
    const head = marketingHead(ORIGIN, page({ locale: 'tr', contentLocale: 'tr' }))
    expect(linkOf(head, 'canonical')).toEqual([{ rel: 'canonical', href: `${ORIGIN}/tr/faq` }])
    expect(linkOf(head, 'alternate').map((link) => link.hrefLang)).toEqual(['en', 'tr', 'x-default'])
    expect(metaOf(head, 'og:image')).toEqual({ property: 'og:image', content: `${ORIGIN}/api/cms/asset/og.png` })
    // An image without alt text is described by the page title.
    expect(metaOf(head, 'og:image:alt')).toEqual({ property: 'og:image:alt', content: 'FAQ' })
  })

  it('a closed locale: canonical en, no hreflang', () => {
    const head = marketingHead(ORIGIN, page({ locale: 'de', contentLocale: 'en' }))
    expect(linkOf(head, 'canonical')).toEqual([{ rel: 'canonical', href: `${ORIGIN}/faq` }])
    expect(linkOf(head, 'alternate')).toEqual([])
  })

  it('contact: canonical and hreflang from its live map; a closed locale points at the English page', () => {
    const contact = (over: Partial<PublicPage>) => page({ pageKey: 'contact', texts: resolveTexts(['contact', 'shared'], 'en', []), ...over })
    const live = marketingHead(ORIGIN, contact({ locale: 'tr', contentLocale: 'tr', livePages: { landing: ['en'], pricing: ['en'], faq: ['en'], contact: ['en', 'tr'] } }))
    expect(linkOf(live, 'canonical')).toEqual([{ rel: 'canonical', href: `${ORIGIN}/tr/contact` }])
    expect(linkOf(live, 'alternate').map((link) => link.href)).toEqual([`${ORIGIN}/contact`, `${ORIGIN}/tr/contact`, `${ORIGIN}/contact`])
    const closed = marketingHead(ORIGIN, contact({ locale: 'fr', contentLocale: 'en' }))
    expect(linkOf(closed, 'canonical')).toEqual([{ rel: 'canonical', href: `${ORIGIN}/contact` }])
    expect(linkOf(closed, 'alternate')).toEqual([])
    expect(jsonLdTypes(closed)).toEqual(['Organization'])
  })

  it('JSON-LD per page: Organization everywhere (settings), WebSite on landing, SoftwareApplication on landing and pricing', () => {
    const faq = marketingHead(ORIGIN, page())
    expect(jsonLdTypes(faq)).toEqual(['Organization'])
    const org = JSON.parse(faq.scripts[0]?.children ?? '{}') as Record<string, unknown>
    expect(org).toMatchObject({ legalName: 'VizCad Ltd.', sameAs: ['https://github.com/vizcad'], logo: `${ORIGIN}/vizcad-logo-512.png` })
    expect(jsonLdTypes(marketingHead(ORIGIN, page({ pageKey: 'landing' })))).toEqual(['Organization', 'WebSite', 'SoftwareApplication'])
    const pricing = marketingHead(ORIGIN, page({ pageKey: 'pricing' }))
    expect(jsonLdTypes(pricing)).toEqual(['Organization', 'SoftwareApplication'])
    expect(pricing.scripts[1]?.children).not.toContain('offers')
  })
})

describe('visibleFaq', () => {
  it('hides an item whose question or answer is empty', () => {
    const texts = resolveTexts(['faq'], 'en', [{ key: 'faq.what.q', locale: 'en', value: '' }])
    const items = visibleFaq(textLookup(texts))
    expect(items.map((item) => item.id)).not.toContain('what')
    expect(items.length).toBeGreaterThan(0)
    expect(items.every((item) => item.question !== '' && item.answer !== '')).toBe(true)
  })
})

describe('planBytes', () => {
  it('binary steps with short names', () => {
    expect(planBytes(5 * 1024 ** 3, 'en')).toBe('5 GB')
    expect(planBytes(100 * 1024 ** 2, 'en')).toBe('100 MB')
    expect(planBytes(1.5 * 1024 ** 3, 'tr')).toBe('1,5 GB')
  })
})
