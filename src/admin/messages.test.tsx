// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '#/components/ui/test-utils'
import { UiProvider } from '#/components/ui/UiProvider'
import { I18nProvider } from '#/i18n'
import { AdminLayout } from './AdminLayout'
import { MessagesPage } from './MessagesPage'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/admin/cms/messages', searchStr: '' }),
  useParams: () => ({ _splat: 'cms/messages' }),
}))

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, name: `Name ${id}`, email: `${id}@example.com`, company: null, message: `Hello\nfrom ${id}`, locale: 'tr', createdAt: 1795514400, emailedAt: 1795514400, emailAttempts: 1, ...overrides,
})

const mount = (pages: Record<number, { total: number; failed: number; pending: number; rows: Array<ReturnType<typeof row>> }>) => {
  const asked: Array<unknown> = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const body = JSON.parse(String(init?.body ?? '{}')) as { page?: number }
    if (url.endsWith('/listPurges')) return Response.json({ ok: true, data: { configured: true, total: 0, failed: 0, rows: [] } })
    asked.push(body.page)
    return Response.json({ ok: true, data: { pageSize: 50, ...pages[body.page ?? 1] } })
  })
  render(
    <I18nProvider initialLocale="en">
      <UiProvider>
        <AdminLayout>
          <MessagesPage />
        </AdminLayout>
      </UiProvider>
    </I18nProvider>,
  )
  return { asked, user: userEvent.setup() }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('contact messages screen', () => {
  it('lists messages with their delivery state, warns about undelivered ones, and pages', async () => {
    const { asked, user } = mount({
      1: {
        total: 52, failed: 1, pending: 1,
        rows: [row('a', { company: 'Acme' }), row('b', { emailedAt: null, emailAttempts: 5 }), row('c', { emailedAt: null, emailAttempts: 2, email: 'x?bcc=evil@example.com' })],
      },
      2: { total: 52, failed: 1, pending: 1, rows: [row('z')] },
    })
    expect(await screen.findByText('52 messages · 1 not delivered · 1 waiting for a retry')).toBeInTheDocument()
    expect(screen.getByText('1 message could not be emailed after 5 tries. Read it here and answer by email.')).toBeInTheDocument()
    expect(screen.getByText('Company: Acme')).toBeInTheDocument()
    expect(screen.getByText('Emailed')).toBeInTheDocument()
    expect(screen.getByText('Not delivered · 5 tries')).toBeInTheDocument()
    expect(screen.getByText('Waiting · 2 tries')).toBeInTheDocument()
    // The address is encoded: a `?` in it cannot add a bcc to the reply.
    expect(screen.getByRole('link', { name: 'x?bcc=evil@example.com' })).toHaveAttribute('href', 'mailto:x%3Fbcc%3Devil%40example.com')
    expect(screen.getByRole('button', { name: 'Newer' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Older' }))
    expect(await screen.findByText('Name z')).toBeInTheDocument()
    expect(asked).toEqual([1, 2])
  })

  it('shows an empty state', async () => {
    mount({ 1: { total: 0, failed: 0, pending: 0, rows: [] } })
    expect(await screen.findByText('No messages yet. Messages from the contact form appear here.')).toBeInTheDocument()
  })
})
