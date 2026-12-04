// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '#/components/ui/test-utils'
import { UiProvider } from '#/components/ui/UiProvider'
import { I18nProvider } from '#/i18n'
import type { AdminTextRow } from '#/shared/cmsTypes'
import { AdminLayout } from './AdminLayout'
import { type AdminScenario, fixtureCmsFetch } from './fixture'
import { PageDetail, PagesPage } from './PagesPage'
import { adminPaths, parseAdminPath, textsSearchOf } from './routes'
import { settingsOf, SettingsPage } from './SettingsPage'
import { adminText } from './text'
import { draftOf, TextsPage } from './TextsPage'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ pathname: '/admin/cms/texts', searchStr: '' }),
  useBlocker: () => undefined,
  useParams: () => ({ _splat: 'cms/texts' }),
}))

type Call = { operation: string; body: Record<string, unknown> }

const mount = (ui: React.ReactNode, scenario: AdminScenario = 'admin') => {
  const calls: Array<Call> = []
  const inner = fixtureCmsFetch(scenario)
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ operation: url.split('/api/cms/')[1] ?? '', body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> })
    return inner(input, init)
  })
  render(
    <I18nProvider initialLocale="en">
      <UiProvider>
        <AdminLayout>{ui}</AdminLayout>
      </UiProvider>
    </I18nProvider>,
  )
  return { calls, user: userEvent.setup() }
}

const ops = (calls: ReadonlyArray<Call>) => calls.map((c) => c.operation).filter((o) => o !== 'listPurges')

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  navigate.mockReset()
})

describe('admin routes for 6d', () => {
  it('parses and builds the pages, texts and settings paths', () => {
    expect(parseAdminPath('cms/pages')).toEqual({ screen: 'pages' })
    expect(parseAdminPath('cms/pages/pricing')).toEqual({ screen: 'page', pageKey: 'pricing' })
    expect(parseAdminPath('cms/pages/blog')).toEqual({ screen: 'missing' })
    expect(parseAdminPath('cms/texts')).toEqual({ screen: 'texts' })
    expect(parseAdminPath('cms/settings')).toEqual({ screen: 'settings' })
    expect(adminPaths.page('faq', 'tr')).toBe('/admin/cms/pages/faq?locale=tr')
    expect(adminPaths.texts({ group: 'landing', locale: 'tr', missingOnly: true })).toBe('/admin/cms/texts?page=landing&locale=tr&missing=1')
    expect(adminPaths.texts()).toBe('/admin/cms/texts')
    expect(textsSearchOf('?page=faq&locale=de&missing=1')).toEqual({ group: 'faq', locale: 'de', missingOnly: true })
    expect(textsSearchOf('?page=nope&locale=xx')).toEqual({ group: 'shared', locale: 'en', missingOnly: false })
  })
})

describe('text drafts from edits', () => {
  const row = (over: Partial<AdminTextRow>): AdminTextRow => ({
    key: 'landing.hero.title',
    group: 'landing',
    max: 90,
    required: true,
    hideable: false,
    placeholders: [],
    english: 'Open',
    code: null,
    live: null,
    draft: null,
    publishedAt: null,
    stale: false,
    missing: false,
    ...over,
  })

  it('an edit equal to the live value drops the draft; an emptied plain key resets to its default', () => {
    expect(draftOf(row({ live: 'Aç' }), { text: ' Aç ', hidden: false })).toBeNull()
    expect(draftOf(row({ live: 'Aç' }), { text: '', hidden: false })).toBe('')
    expect(draftOf(row({}), { text: '', hidden: false })).toBeNull()
    expect(draftOf(row({}), { text: 'Yeni', hidden: false })).toBe('Yeni')
  })

  it('a hideable item is hidden only on purpose', () => {
    const faq = row({ key: 'faq.what.q', hideable: true })
    expect(draftOf(faq, { text: '', hidden: true })).toBe('')
    expect(draftOf(faq, { text: '', hidden: false })).toBeNull()
    expect(draftOf({ ...faq, live: '' }, { text: '', hidden: true })).toBeNull()
  })
})

describe('site texts screen', () => {
  it('shows English beside each field and publishes the group after saving the edits', async () => {
    const { calls, user } = mount(<TextsPage search={{ group: 'landing', locale: 'tr', missingOnly: false }} />)
    const field = await screen.findByLabelText('landing.hero.title (tr)')
    expect(field).toHaveValue('CAD dosyalarını tarayıcıda aç ve paylaş')
    expect(screen.getByText('Open and share 3D CAD files in the browser')).toHaveAttribute('lang', 'en')
    // English was published after this translation.
    expect(within(field.closest('li') as HTMLElement).getByText('English changed since')).toBeInTheDocument()

    await user.clear(field)
    await user.type(field, 'Yeni başlık')
    expect(screen.getByText('Unsaved edits')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Publish (1)' }))
    await screen.findByText(/1 text published/)
    const sent = calls.filter((c) => c.operation === 'saveTextDrafts' || c.operation === 'publishTexts')
    expect(sent).toEqual([
      { operation: 'saveTextDrafts', body: { drafts: [{ key: 'landing.hero.title', locale: 'tr', value: 'Yeni başlık' }] } },
      { operation: 'publishTexts', body: { group: 'landing', locale: 'tr' } },
    ])
  })

  it('a parameter mismatch shows under its field and nothing is published', async () => {
    const { calls, user } = mount(<TextsPage search={{ group: 'pricing', locale: 'tr', missingOnly: false }} />)
    const field = await screen.findByLabelText('pricing.free.seats (tr)')
    await user.clear(field)
    await user.click(field)
    await user.paste('En çok {sayi} kişi')
    await user.click(screen.getByRole('button', { name: 'Save drafts (1)' }))
    expect(await screen.findByText('Use the same {parameters} as the English text.')).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(ops(calls)).not.toContain('publishTexts')
  })

  it('"only missing" lists the keys without a value in that locale; publishing is off without purge config', async () => {
    mount(<TextsPage search={{ group: 'pricing', locale: 'de', missingOnly: true }} />, 'admin-nopurge')
    expect(await screen.findByLabelText('pricing.meta.title (de)')).toBeInTheDocument()
    expect(screen.getAllByText('Missing').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /Publish/ })).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('pages screen', () => {
  it('names each page state in words per locale', async () => {
    mount(<PagesPage />)
    const home = (await screen.findByRole('heading', { name: /Home/ })).closest('section') as HTMLElement
    const tr = within(home).getByRole('link', { name: /Türkçe/ })
    expect(tr).toHaveAttribute('href', '/admin/cms/pages/landing?locale=tr')
    expect(within(tr).getByText('Live')).toBeInTheDocument()
    const de = within(home).getByRole('link', { name: /Deutsch/ })
    expect(within(de).getByText('English fallback')).toBeInTheDocument()
    expect(within(de).getByText(/texts? missing/)).toBeInTheDocument()
    expect(within(de).getByText('1 unpublished text')).toBeInTheDocument()
  })

  it('a locale with missing texts cannot go live and lists them', async () => {
    const { calls } = mount(<PageDetail pageKey="pricing" locale="de" />)
    const toggle = await screen.findByRole('switch', { name: /Publish in this language/ })
    expect(toggle).toBeDisabled()
    expect(screen.getByText('Translate these texts first:')).toBeInTheDocument()
    expect(screen.getByText('pricing.meta.title')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open site texts' })).toHaveAttribute('href', '/admin/cms/texts?page=pricing&locale=de&missing=1')
    expect(ops(calls)).not.toContain('setPageLive')
  })

  it('a complete locale goes live or off; English is always live', async () => {
    const { calls, user } = mount(<PageDetail pageKey="landing" locale="tr" />)
    const toggle = await screen.findByRole('switch', { name: /Publish in this language/ })
    expect(toggle).toBeChecked()
    await user.click(toggle)
    await screen.findByText(/Taken offline in this language/)
    expect(calls.find((c) => c.operation === 'setPageLive')?.body).toEqual({ pageKey: 'landing', locale: 'tr', live: false })
    cleanup()
    mount(<PageDetail pageKey="landing" locale="en" />)
    expect(await screen.findByRole('switch', { name: /Publish in this language/ })).toBeDisabled()
    expect(screen.getByText('English is always live.')).toBeInTheDocument()
  })

  it('SEO is a draft until published; the preview reads the draft', async () => {
    const { calls, user } = mount(<PageDetail pageKey="faq" locale="en" />)
    const title = await screen.findByLabelText('Title')
    expect(title).toHaveAttribute('placeholder', 'Frequently asked questions · VizCad')
    await user.type(title, 'VizCad FAQ')
    expect(screen.getAllByText('VizCad FAQ').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByText('Draft saved; the live page has not changed.')
    expect(calls.find((c) => c.operation === 'savePageSeoDraft')?.body).toEqual({ pageKey: 'faq', locale: 'en', title: 'VizCad FAQ', description: null, ogAssetId: null })
    await screen.findByText('The draft differs from the live SEO.')
    await user.click(screen.getByRole('button', { name: 'Publish SEO' }))
    await screen.findByText(/SEO published/)
    expect(calls.find((c) => c.operation === 'publishPageSeo')?.body).toEqual({ pageKey: 'faq', locale: 'en' })
  })
})

describe('settings screen', () => {
  const text = adminText('en')
  const base = {
    legalName: '',
    sameAs: '',
    logoAssetId: null,
    contactRecipient: '',
    defaultOg: { en: null, tr: null, de: null, es: null, fr: null },
    controllerName: '',
    controllerAddress: '',
    controllerEmail: '',
  }

  it('checks links, emails and the all-or-nothing controller before sending', () => {
    expect(settingsOf({ ...base, sameAs: 'http://x.com' }, text)).toEqual({ errors: { sameAs: text.settings.sameAsInvalid } })
    expect(settingsOf({ ...base, controllerName: 'VizCad Ltd' }, text)).toEqual({ errors: { controller: text.settings.controllerPartial } })
    expect(settingsOf({ ...base, contactRecipient: 'nope' }, text)).toEqual({ errors: { contactRecipient: text.settings.emailInvalid } })
    expect(settingsOf({ ...base, sameAs: ' https://a.com \n\nhttps://b.com', controllerName: 'V', controllerAddress: 'Ankara', controllerEmail: 'kvkk@viz-cad.com' }, text)).toEqual({
      settings: {
        legalName: null,
        sameAs: ['https://a.com', 'https://b.com'],
        logoAssetId: null,
        contactRecipient: null,
        defaultOg: base.defaultOg,
        legalController: { name: 'V', address: 'Ankara', email: 'kvkk@viz-cad.com' },
      },
    })
  })

  it('saves every setting in one call and says the host was purged', async () => {
    const { calls, user } = mount(<SettingsPage />)
    const name = await screen.findByLabelText('Legal name')
    expect(name).toHaveValue('VizCad')
    await user.clear(name)
    await user.type(name, 'VizCad Teknoloji')
    await user.type(screen.getByLabelText('Recipient'), 'hello@viz-cad.com')
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    await screen.findByText('Settings saved · host purge sent')
    await waitFor(() => expect(calls.find((c) => c.operation === 'saveSettings')?.body).toMatchObject({ legalName: 'VizCad Teknoloji', contactRecipient: 'hello@viz-cad.com', sameAs: ['https://www.linkedin.com/company/vizcad'] }))
  })
})
