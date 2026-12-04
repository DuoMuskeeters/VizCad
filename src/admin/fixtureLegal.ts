import type { Locale } from '#/i18n/locales'
import { type AdminLegalDoc, type AdminLegalDraft, type LegalKind, legalKinds, legalLocalesOf } from '#/shared/legalTypes'

/**
 * Dev only: the Legal screen's operations for the `?fixture=admin` stand-in (admin/fixture.ts). A short sample text
 * stands in for the server's seeded DRAFTS (those stay server side); the rules shown match publishLegal's.
 */
const T = 1_795_651_200
const SAMPLE = '> **DRAFT. Not legal advice.** Review with a lawyer before publishing.\n\n## 1. Who we are\n\n{{controller.name}}, {{controller.address}}.\n\n## 2. What we collect\n\n[[TO DECIDE: retention of server logs]]\n'
const MARKER = /^[ \t]{0,3}>[ \t]*\*\*(?:DRAFT|TASLAK)\b|\[\[\s*(?:TO DECIDE|KARAR)\b/mu
const needsController = (kind: LegalKind, md: string) => kind === 'privacy' || kind === 'kvkk' || /\{\{\s*controller\./u.test(md)

type Respond = (data: unknown) => Response
type Fail = (status: number, error: string, extra?: Record<string, unknown>) => Response

export const legalFixture = (seeded: boolean) => {
  const docs = new Map<string, AdminLegalDoc>()
  for (const kind of legalKinds)
    for (const locale of legalLocalesOf(kind))
      docs.set(`${kind}|${locale}`, {
        kind,
        locale,
        versions: seeded && kind === 'terms' && locale === 'en' ? [{ version: 1, effectiveAt: T - 60 * 86_400, publishedAt: T - 60 * 86_400, changeSummary: null }] : [],
        draft: null,
      })
  const view = (draft: Omit<AdminLegalDraft, 'marked' | 'needsController'>): AdminLegalDraft => ({ ...draft, marked: MARKER.test(draft.contentMd), needsController: needsController(draft.kind, draft.contentMd) })
  const byDraft = (id: unknown) => [...docs.values()].find((d) => d.draft?.id === id)
  let n = 0
  if (seeded) {
    // `/admin/cms/legal/legal-seed?fixture=admin` opens a draft directly.
    const privacy = docs.get('privacy|en')
    if (privacy !== undefined)
      docs.set('privacy|en', { ...privacy, draft: view({ id: 'legal-seed', kind: 'privacy', locale: 'en', version: 1, title: 'Privacy Policy', contentMd: SAMPLE, changeSummary: null, effectiveAt: T, createdAt: T }) })
  }
  return (operation: string, body: Record<string, unknown>, ok: Respond, fail: Fail, controller: boolean): Response | null => {
    const controllerSet = () => controller
    switch (operation) {
      case 'listLegal':
        return ok({ docs: [...docs.values()], controllerSet: controllerSet() })
      case 'createLegalDraft': {
        const doc = docs.get(`${String(body['kind'])}|${String(body['locale'])}`)
        if (doc === undefined) return fail(404, 'LegalUnavailable')
        if (doc.draft !== null) return ok(doc.draft)
        n += 1
        const draft = view({ id: `legal-${n}`, kind: doc.kind, locale: doc.locale as Locale, version: (doc.versions[0]?.version ?? 0) + 1, title: doc.kind, contentMd: SAMPLE, changeSummary: null, effectiveAt: T, createdAt: T })
        docs.set(`${doc.kind}|${doc.locale}`, { ...doc, draft })
        return ok(draft)
      }
      case 'saveLegalDraft': {
        const doc = byDraft(body['id'])
        if (doc?.draft == null) return fail(404, 'LegalUnavailable')
        const draft = view({ ...doc.draft, title: String(body['title']), contentMd: String(body['contentMd']), changeSummary: (body['changeSummary'] as string | null) ?? null, effectiveAt: Number(body['effectiveAt']) })
        docs.set(`${doc.kind}|${doc.locale}`, { ...doc, draft })
        return ok(draft)
      }
      case 'previewLegal': {
        const doc = byDraft(body['id'])
        if (doc?.draft == null) return fail(404, 'LegalUnavailable')
        const html = doc.draft.contentMd
          .split('\n\n')
          .map((block) => (block.startsWith('## ') ? `<h2>${block.slice(3)}</h2>` : `<p>${block.replace(/[<>&]/g, '')}</p>`))
          .join('')
        return ok({ title: doc.draft.title, contentHtml: html, toc: [], version: doc.draft.version, effectiveAt: doc.draft.effectiveAt, controllerFilled: controllerSet() })
      }
      case 'publishLegal': {
        const doc = byDraft(body['id'])
        if (doc?.draft == null) return fail(404, 'LegalUnavailable')
        if (doc.draft.marked) return fail(422, 'PublishBlocked', { reason: 'draft-marker' })
        if (doc.draft.needsController && !controllerSet()) return fail(422, 'PublishBlocked', { reason: 'no-controller' })
        const { version, effectiveAt, changeSummary } = doc.draft
        docs.set(`${doc.kind}|${doc.locale}`, { ...doc, draft: null, versions: [{ version, effectiveAt, publishedAt: T, changeSummary }, ...doc.versions] })
        return ok({ path: `/legal/${doc.kind}`, version, purgeTargets: 8, purge: { done: 8, failed: 0, dropped: 0, queued: 0, calls: 1 } })
      }
      case 'discardLegalDraft': {
        const doc = byDraft(body['id'])
        if (doc?.draft == null) return fail(404, 'LegalUnavailable')
        docs.set(`${doc.kind}|${doc.locale}`, { ...doc, draft: null })
        return ok({ discarded: true })
      }
      default:
        return null
    }
  }
}
