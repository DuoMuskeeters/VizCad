// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '#/components/ui/test-utils'
import { UiProvider } from '#/components/ui/UiProvider'
import { I18nProvider } from '#/i18n'
import type { AdminLegalDoc, AdminLegalDraft, AdminLegalList } from '#/shared/legalTypes'
import { AdminLayout } from './AdminLayout'
import { dayOf, LegalDraftPage, LegalPage, secondsOfDay } from './LegalPage'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ pathname: '/admin/cms/legal', searchStr: '' }),
  useParams: () => ({ _splat: 'cms/legal' }),
}))
// The CodeMirror editor is lazy and client only; the test uses the textarea fallback.
vi.mock('@tanstack/react-start', () => ({ createClientOnlyFn: () => () => new Promise(() => {}) }))

const T = 1_795_651_200 // 2026-11-26 00:00 UTC

const draft = (over: Partial<AdminLegalDraft> = {}): AdminLegalDraft => ({
  id: 'd1', kind: 'privacy', locale: 'en', version: 2, title: 'Privacy Policy', contentMd: '## Intro\n\nText', changeSummary: null,
  effectiveAt: T, createdAt: T, marked: false, needsController: true, ...over,
})

const docs = (privacyDraft: AdminLegalDraft | null): ReadonlyArray<AdminLegalDoc> => [
  { kind: 'terms', locale: 'en', versions: [], draft: null },
  { kind: 'privacy', locale: 'en', versions: [{ version: 1, effectiveAt: T - 86_400 * 30, publishedAt: T - 86_400 * 30, changeSummary: null }], draft: privacyDraft },
  { kind: 'kvkk', locale: 'tr', versions: [], draft: null },
]

const mount = (list: AdminLegalList, screenEl: 'list' | 'draft', replies: Record<string, unknown> = {}) => {
  const calls: Array<{ op: string; body: Record<string, unknown> }> = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const op = url.split('/').pop() ?? ''
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    if (op === 'listPurges') return Response.json({ ok: true, data: { configured: true, total: 0, failed: 0, rows: [] } })
    calls.push({ op, body })
    if (op === 'listLegal') return Response.json({ ok: true, data: list })
    const reply = replies[op]
    return reply instanceof Response ? reply : Response.json({ ok: true, data: reply })
  })
  render(
    <I18nProvider initialLocale="en">
      <UiProvider>
        <AdminLayout>{screenEl === 'list' ? <LegalPage /> : <LegalDraftPage draftId="d1" />}</AdminLayout>
      </UiProvider>
    </I18nProvider>,
  )
  return { calls, user: userEvent.setup() }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  navigate.mockReset()
})

describe('legal admin (6e)', () => {
  it('converts the effective date as a UTC day', () => {
    expect(dayOf(T)).toBe('2026-11-26')
    expect(secondsOfDay('2026-11-26')).toBe(T)
    expect(secondsOfDay('26.11.2026')).toBeNull()
  })

  it('lists documents per locale, warns about the controller, and starts a draft', async () => {
    const { calls, user } = mount({ docs: docs(null), controllerSet: false }, 'list', { createLegalDraft: draft({ id: 'new', kind: 'terms', version: 1 }) })
    expect(await screen.findByText(/The data controller is not set/)).toBeInTheDocument()
    expect(screen.getByText(/The starting texts are DRAFTS/)).toBeInTheDocument()
    const privacy = screen.getByRole('region', { name: 'Privacy Policy' })
    expect(within(privacy).getByText(/^v1 in force since/)).toBeInTheDocument()
    expect(within(privacy).getByRole('link', { name: 'View' })).toHaveAttribute('href', '/legal/privacy')
    const terms = screen.getByRole('region', { name: 'Terms of Service' })
    expect(within(terms).getByText('Not published')).toBeInTheDocument()
    await user.click(within(terms).getByRole('button', { name: 'Start draft' }))
    expect(calls.find((c) => c.op === 'createLegalDraft')?.body).toEqual({ kind: 'terms', locale: 'en' })
    expect(navigate).toHaveBeenCalledWith({ href: '/admin/cms/legal/new' })
  })

  it('blocks publishing while the DRAFT notice is in the text or the controller is missing', async () => {
    mount({ docs: docs(draft({ marked: true })), controllerSet: false }, 'draft')
    const publish = await screen.findByRole('button', { name: 'Publish version' })
    expect(publish).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getAllByText(/Remove the DRAFT notice/).length).toBeGreaterThan(0)
    cleanup()
    mount({ docs: docs(draft()), controllerSet: false }, 'draft')
    expect(await screen.findByRole('button', { name: 'Publish version' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText(/The data controller is not set/)).toBeInTheDocument()
  })

  it('saves, previews, and publishes after the irreversible-step confirmation', async () => {
    const { calls, user } = mount({ docs: docs(draft()), controllerSet: true }, 'draft', {
      saveLegalDraft: draft({ title: 'Privacy', changeSummary: 'New processor' }),
      previewLegal: { title: 'Privacy', contentHtml: '<h2 id="intro">Intro</h2><p>Text</p>', toc: [], version: 2, effectiveAt: T, controllerFilled: true },
      publishLegal: { path: '/legal/privacy', version: 2, purgeTargets: 9, purge: { done: 9, failed: 0, dropped: 0, queued: 0, calls: 1 } },
    })
    const title = await screen.findByRole('textbox', { name: 'Title' })
    await user.clear(title)
    await user.type(title, 'Privacy')
    await user.type(screen.getByRole('textbox', { name: /What changed/ }), 'New processor')
    // Unsaved: publishing waits for a save.
    expect(screen.getByRole('button', { name: 'Publish version' })).toHaveAttribute('aria-disabled', 'true')
    await user.click(screen.getByRole('button', { name: 'Preview' }))
    expect(await screen.findByRole('heading', { name: 'Intro' })).toBeInTheDocument()
    expect(calls.find((c) => c.op === 'saveLegalDraft')?.body).toEqual({ id: 'd1', title: 'Privacy', contentMd: '## Intro\n\nText', changeSummary: 'New processor', effectiveAt: T })
    await user.click(screen.getByRole('button', { name: 'Publish version' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/This cannot be undone/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }))
    expect(calls.find((c) => c.op === 'publishLegal')?.body).toEqual({ id: 'd1' })
    expect(await screen.findByText('Version 2 published.')).toBeInTheDocument()
    expect(navigate).toHaveBeenCalledWith({ href: '/admin/cms/legal' })
  })

  it('says why a publish was refused', async () => {
    const { user } = mount({ docs: docs(draft()), controllerSet: true }, 'draft', {
      publishLegal: Response.json({ ok: false, error: 'PublishBlocked', reason: 'invalid-fields', fields: ['effectiveAt'] }, { status: 409 }),
    })
    await user.click(await screen.findByRole('button', { name: 'Publish version' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }))
    expect(await screen.findByText('The effective date is before the previous version’s.')).toBeInTheDocument()
  })
})
