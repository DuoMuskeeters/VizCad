import { describe, expect, it } from 'vitest'
import { LEGAL_LIMITS, legalKinds, legalLocalesOf } from '#/shared/legalTypes'
import { fillController, hasDraftMarker, inlineText, legalToc, needsController, usesControllerPlaceholders } from './legal'
import { LEGAL_TITLES, seedDraft } from './legalDrafts'
import { SESSION_RETENTION_DAYS } from '../programs/sessionCleanup'
import { renderMarkdown } from './markdown'

const controller = { name: 'VizCad Teknoloji A.Ş.', address: 'Örnek Mah. 1\nİstanbul', email: 'privacy@viz-cad.com' }

describe('legal helpers (docs/12 §8.2)', () => {
  it('the DRAFT notice and open items block publishing; a reviewed text does not', () => {
    expect(hasDraftMarker('> **DRAFT. Not legal advice.**\n\nText')).toBe(true)
    expect(hasDraftMarker('Intro\n\n> **TASLAK.** Hukuki görüş değildir.')).toBe(true)
    expect(hasDraftMarker('## Liability\n\n[[TO DECIDE: limitation]]')).toBe(true)
    expect(hasDraftMarker('[[ KARAR: mahkeme ]]')).toBe(true)
    expect(hasDraftMarker('## Terms\n\nThis is a draft of nothing. **Draft** in bold is fine.')).toBe(false)
  })

  it('privacy and kvkk always need the controller; another text only when it names it', () => {
    expect(needsController('privacy', 'no placeholder')).toBe(true)
    expect(needsController('kvkk', '')).toBe(true)
    expect(needsController('terms', 'plain text')).toBe(false)
    expect(needsController('terms', 'Write to {{ controller.email }}.')).toBe(true)
    expect(usesControllerPlaceholders('{{controller.name}}')).toBe(true)
    expect(usesControllerPlaceholders('{{controller.phone}}')).toBe(false)
  })

  it('fills every placeholder on one line, with markup characters escaped', () => {
    const text = fillController('**{{controller.name}}**, {{controller.address}}. Mail: {{controller.email}}; again {{controller.email}}', controller)
    expect(text).toBe('**VizCad Teknoloji A.Ş.**, Örnek Mah. 1, İstanbul. Mail: privacy@viz-cad.com; again privacy@viz-cad.com')
    expect(inlineText('Foo *Bar* [x](javascript:alert(1)) <b>\n# Heading')).toBe('Foo \\*Bar\\* \\[x\\](javascript:alert(1)) \\<b\\>, \\# Heading')
    const html = renderMarkdown(fillController('{{controller.name}}', { ...controller, name: '<script>alert(1)</script> [a](javascript:x)' }), { locale: 'en' }).html
    expect(html).not.toContain('<script')
    expect(html).not.toContain('href=')
  })

  it('reads the contents list from the stored HTML, with the renderer ids and decoded text', () => {
    const { html } = renderMarkdown('## 1. Who & why\n\nText\n\n### Data <kinds>\n\n## Rights', { locale: 'en' })
    expect(legalToc(html)).toEqual([
      { depth: 2, id: '1-who-why', text: '1. Who & why' },
      { depth: 3, id: 'data-kinds', text: 'Data <kinds>' },
      { depth: 2, id: 'rights', text: 'Rights' },
    ])
  })
})

describe('seed drafts (K10)', () => {
  it('every document has a seed in each of its locales, marked DRAFT, within the size limit, rendering cleanly', () => {
    for (const kind of legalKinds) {
      for (const locale of legalLocalesOf(kind)) {
        const seed = seedDraft(kind, locale)
        expect(seed.title, `${kind}.${locale}`).toBe(LEGAL_TITLES[kind][locale])
        expect(seed.contentMd.length, `${kind}.${locale}`).toBeGreaterThan(500)
        expect(hasDraftMarker(seed.contentMd), `${kind}.${locale}`).toBe(true)
        expect(new TextEncoder().encode(seed.contentMd).length, `${kind}.${locale}`).toBeLessThanOrEqual(LEGAL_LIMITS.contentMd)
        const rendered = renderMarkdown(fillController(seed.contentMd, controller), { locale })
        expect(rendered.exceeded, `${kind}.${locale}`).toBeUndefined()
        expect(rendered.warnings.droppedLinks, `${kind}.${locale}`).toEqual([])
        expect(rendered.warnings.rawHtmlTags, `${kind}.${locale}`).toEqual([])
      }
    }
  })

  it('Turkish is written for every document; the other locales start from English', () => {
    for (const kind of ['terms', 'privacy', 'cookies', 'subprocessors'] as const) {
      expect(seedDraft(kind, 'tr').contentMd).toContain('TASLAK')
      expect(seedDraft(kind, 'de').contentMd).toBe(seedDraft(kind, 'en').contentMd)
      expect(seedDraft(kind, 'de').title).toBe(LEGAL_TITLES[kind].de)
    }
    expect(seedDraft('kvkk', 'tr').contentMd).toContain('6698')
  })

  it('privacy and kvkk name the controller through placeholders, so publishing fills them from Settings', () => {
    for (const [kind, locale] of [['privacy', 'en'], ['privacy', 'tr'], ['kvkk', 'tr']] as const) {
      const md = seedDraft(kind, locale).contentMd
      for (const field of ['name', 'address', 'email']) expect(md, `${kind}.${locale}`).toContain(`{{controller.${field}}}`)
    }
  })

  it('the drafts describe what the product does: retention periods and processors match the code', () => {
    const privacy = seedDraft('privacy', 'en').contentMd
    for (const fact of ['365 days', '90 days', '30 days in the trash', 'Cloudflare', 'Turnstile', 'Google']) expect(privacy).toContain(fact)
    expect(seedDraft('cookies', 'en').contentMd).toContain('__Secure-better-auth.session_token')
  })

  it('the decided items stay decided in both languages (minimum age 18, session retention = pruneExpiredSessions)', () => {
    expect(SESSION_RETENTION_DAYS).toBe(30)
    expect(seedDraft('privacy', 'en').contentMd).toContain('30 days after the session expires')
    expect(seedDraft('privacy', 'tr').contentMd).toContain('oturum süresi dolduktan 30 gün sonra silinir')
    expect(seedDraft('kvkk', 'tr').contentMd).toContain('oturum süresi dolduktan 30 gün sonra silinir')
    expect(seedDraft('terms', 'en').contentMd).toContain('at least 18 years old')
    expect(seedDraft('terms', 'tr').contentMd).toContain('En az 18 yaşında')
    expect(seedDraft('privacy', 'en').contentMd).toContain('aged 18 or over')
    expect(seedDraft('privacy', 'tr').contentMd).toContain('18 yaşını doldurmuş')
    for (const locale of ['en', 'tr'] as const) {
      expect(seedDraft('terms', locale).contentMd, locale).toContain('6502')
      expect(seedDraft('cookies', locale).contentMd, locale).toContain('`__cf_bm`')
      // The open items left are only the ones that wait for the operating company (Q9).
      for (const kind of ['terms', 'privacy', 'subprocessors'] as const) {
        const open = seedDraft(kind, locale).contentMd.match(/\[\[(?:TO DECIDE|KARAR):[^\]]*\]\]/gu) ?? []
        for (const item of open.filter((m) => !m.includes('…'))) expect(item, `${kind}.${locale}`).toContain('Q9')
      }
      expect(seedDraft('cookies', locale).contentMd, locale).not.toMatch(/\[\[(?:TO DECIDE|KARAR):\s*[^…\s\]]/u)
    }
  })
})
