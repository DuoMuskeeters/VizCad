import { describe, expect, it } from 'vitest'
import { keysOfGroup, resolveTexts } from '#/i18n/marketing'
import { LOCALES } from '#/i18n/locales'
import { CONTACT_LIMITS, contactFailures } from '#/shared/contact'
import { reasonOf, RESULT_HEADERS, resultHead } from './result'
import { contactTexts, failureText } from './texts'

describe('contact texts (registry `contact` group)', () => {
  it('every locale is complete in code and fills in the field limits', () => {
    for (const locale of LOCALES) {
      const texts = contactTexts(resolveTexts(['contact'], locale, []))
      for (const value of Object.values(texts)) expect(value, locale).not.toMatch(/\{[a-zA-Z]+\}/)
      expect(texts.messageTooLong, locale).toContain(String(CONTACT_LIMITS.message))
    }
    expect(keysOfGroup('contact').length).toBeGreaterThan(25)
  })

  it('an admin override wins over code; the failure text follows the reason', () => {
    const texts = contactTexts(resolveTexts(['contact'], 'tr', [{ key: 'contact.title', locale: 'tr', value: 'Yaz bize' }]))
    expect(texts.title).toBe('Yaz bize')
    expect(texts.name).toBe('Ad soyad')
    expect(failureText(texts, 'rate')).toBe(texts.failRate)
    expect(failureText(texts, 'unavailable')).toBe(texts.failUnavailable)
  })
})

describe('contact result pages', () => {
  it('never cached, never indexed; an unknown reason reads as unavailable', () => {
    expect(RESULT_HEADERS).toEqual({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' })
    for (const failure of contactFailures) expect(reasonOf(failure)).toBe(failure)
    for (const bad of ['<script>', '', null, undefined, 42, {}]) expect(reasonOf(bad)).toBe('unavailable')
  })

  it('title from the CMS texts when the page data loaded, else the English default', () => {
    expect(resultHead({ ok: false, status: 500 }, 'contact.sent.title', 'Message sent')).toEqual({ meta: [{ title: 'Message sent' }, { name: 'robots', content: 'noindex, nofollow' }] })
    const page = { ok: true, siteOrigin: 'https://vizcad.test', data: { texts: { 'contact.failed.title': 'Mesaj gönderilemedi' } } } as unknown as Parameters<typeof resultHead>[0]
    expect(resultHead(page, 'contact.failed.title', 'Message not sent').meta[0]).toEqual({ title: 'Mesaj gönderilemedi' })
  })
})
