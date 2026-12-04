import { describe, expect, it } from 'vitest'
import { LOCALES } from './locales'
import {
  codeText,
  faqItems,
  formatText,
  isMarketingKey,
  keysOfGroup,
  marketingKeys,
  missingKeys,
  placeholdersOf,
  resolveText,
  resolveTexts,
  samePlaceholders,
  textDef,
  textLookup,
} from './marketing'

describe('marketing text registry', () => {
  it('names every key after its group and keeps code values within limits and with the English parameters', () => {
    expect(marketingKeys.length).toBeGreaterThan(30)
    for (const key of marketingKeys) {
      const def = textDef(key)
      expect(key.startsWith(`${def.group}.`)).toBe(true)
      expect(def.en.length).toBeLessThanOrEqual(def.max)
      for (const locale of LOCALES) {
        const value = codeText(key, locale)
        if (value === undefined) continue
        expect(value.length, `${key} ${locale}`).toBeLessThanOrEqual(def.max)
        expect(samePlaceholders(key, value), `${key} ${locale}`).toBe(true)
      }
    }
  })

  it('has a question and an answer per FAQ item, both hideable', () => {
    for (const id of faqItems) {
      for (const part of ['q', 'a']) {
        const key = `faq.${id}.${part}`
        expect(isMarketingKey(key)).toBe(true)
        if (isMarketingKey(key)) expect(textDef(key).hideable).toBe(true)
      }
    }
  })

  it('keeps Turkish complete for every required key', () => {
    for (const key of marketingKeys) if (textDef(key).required !== false) expect(codeText(key, 'tr'), key).toBeDefined()
  })

  it('reads placeholders and formats them', () => {
    expect(placeholdersOf('{b} and {a} and {a}')).toEqual(['a', 'b'])
    expect(placeholdersOf('no {1x} or { a }')).toEqual([])
    expect(formatText('{storage} of storage, {x}', { storage: '5 GB' })).toBe('5 GB of storage, {x}')
    expect(samePlaceholders('pricing.free.storage', '{storage} depolama')).toBe(true)
    expect(samePlaceholders('pricing.free.storage', 'depolama')).toBe(false)
    expect(samePlaceholders('pricing.free.storage', '{storage} {extra}')).toBe(false)
    expect(samePlaceholders('pricing.title', 'Fiyat {x}')).toBe(false)
  })

  it('isMarketingKey refuses unknown and inherited names', () => {
    expect(isMarketingKey('pricing.title')).toBe(true)
    expect(isMarketingKey('pricing.nope')).toBe(false)
    expect(isMarketingKey('toString')).toBe(false)
  })
})

describe('resolveText (docs/12 §5.2)', () => {
  const key = 'pricing.title'
  it('follows D1 locale → code locale → D1 en → code en', () => {
    expect(resolveText(key, 'tr', { tr: 'Fiyatlar', en: 'Plans' })).toBe('Fiyatlar')
    expect(resolveText(key, 'tr', { en: 'Plans' })).toBe('Fiyatlandırma')
    expect(resolveText(key, 'de', { en: 'Plans' })).toBe('Plans')
    expect(resolveText(key, 'de', {})).toBe('Pricing')
    expect(resolveText(key, 'de', { de: null, en: null })).toBe('Pricing')
    expect(resolveText(key, 'en', { tr: 'Fiyatlar' })).toBe('Pricing')
  })

  it('takes an empty D1 value as a value (a hidden FAQ item)', () => {
    expect(resolveText('faq.what.q', 'tr', { tr: '' })).toBe('')
  })

  it('resolves whole groups from rows, partial D1 included', () => {
    const texts = resolveTexts(['pricing', 'shared'], 'de', [
      { key: 'pricing.title', locale: 'en', value: 'Plans' },
      { key: 'pricing.lead', locale: 'de', value: 'Jeder Arbeitsbereich …' },
      { key: 'shared.nav.signIn', locale: 'de', value: null },
    ])
    expect(texts['pricing.title']).toBe('Plans')
    expect(texts['pricing.lead']).toBe('Jeder Arbeitsbereich …')
    expect(texts['shared.nav.signIn']).toBe('Sign in')
    expect(Object.keys(texts).length).toBe(keysOfGroup('pricing').length + keysOfGroup('shared').length)
    expect(textLookup(texts)('pricing.free.storage', { storage: '5 GB' })).toBe('5 GB of storage per workspace')
    expect(textLookup({})('faq.title')).toBe('Frequently asked questions')
  })
})

describe('missingKeys (setPageLive gate, docs/12 §6.2)', () => {
  it('is empty for en and for tr (complete in code)', () => {
    expect(missingKeys('pricing', 'en', () => undefined)).toEqual([])
    expect(missingKeys('pricing', 'tr', () => undefined)).toEqual([])
  })

  it('lists the page and shared keys without a value in de; D1 values fill them; optional keys never count', () => {
    const all = missingKeys('landing', 'de', () => undefined)
    expect(all).toContain('landing.hero.title')
    expect(all).toContain('shared.nav.signIn')
    expect(all).not.toContain('landing.llms.summary')
    expect(missingKeys('landing', 'de', () => 'Text')).toEqual([])
  })

  it('counts an empty FAQ question as present (hidden on purpose)', () => {
    const missing = missingKeys('faq', 'de', (key) => (key === 'faq.what.q' ? '' : null))
    expect(missing).not.toContain('faq.what.q')
    expect(missing).toContain('faq.what.a')
  })
})
