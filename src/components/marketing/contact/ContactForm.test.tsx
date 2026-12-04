// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '#/components/ui/test-utils'
import { ContactForm } from './ContactForm'
import { resolveTexts } from '#/i18n/marketing'
import { contactTexts } from './texts'

const texts = contactTexts(resolveTexts(['contact'], 'tr', []))

const mount = (respond: () => Promise<Response>) => {
  const sent: Array<Record<string, unknown>> = []
  vi.stubGlobal('fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return respond()
  })
  const { container } = render(<ContactForm locale="tr" texts={texts} />)
  // Stand-in for the token the Turnstile widget writes into the form.
  const token = document.createElement('input')
  token.type = 'hidden'
  token.name = 'turnstileToken'
  token.value = 'tok'
  container.querySelector<HTMLDivElement>('.cf-turnstile')?.appendChild(token)
  return { sent, user: userEvent.setup(), container }
}

const fill = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText('Ad soyad'), 'Ayşe')
  await user.type(screen.getByLabelText('E-posta'), 'ayse@example.com')
  await user.type(screen.getByLabelText('Mesaj'), 'Merhaba')
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ContactForm', () => {
  it('is a real form for the no-JS path: posts to /api/contact with the locale and native checks', () => {
    const { container } = mount(() => Promise.resolve(Response.json({ ok: true })))
    const form = container.querySelector('form')
    expect(form).toHaveAttribute('method', 'post')
    expect(form).toHaveAttribute('action', '/api/contact')
    expect(container.querySelector('input[name=locale]')).toHaveValue('tr')
    expect(screen.getByLabelText('Ad soyad')).toBeRequired()
    expect(screen.getByLabelText('Mesaj')).toHaveAttribute('maxLength', '4000')
    expect(container.querySelector('.cf-turnstile')).toHaveAttribute('data-action', 'contact')
  })

  it('checks fields itself once hydrated: errors under the fields, nothing sent', async () => {
    const { sent, user } = mount(() => Promise.resolve(Response.json({ ok: true })))
    await user.type(screen.getByLabelText('E-posta'), 'nope')
    await user.click(screen.getByRole('button', { name: 'Mesajı gönder' }))
    expect(screen.getByText('Adını yaz.')).toBeInTheDocument()
    expect(screen.getByText('Geçerli bir e-posta adresi yaz, örneğin ad@firma.com.')).toBeInTheDocument()
    expect(screen.getByText('Mesajını yaz.')).toBeInTheDocument()
    expect(screen.getByLabelText('Ad soyad')).toHaveFocus()
    expect(sent).toEqual([])
  })

  it('sends JSON and shows the success text in place', async () => {
    const { sent, user } = mount(() => Promise.resolve(Response.json({ ok: true })))
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Mesajı gönder' }))
    expect(await screen.findByText('Mesajın ulaştı. 2 iş günü içinde dönüyoruz.')).toBeInTheDocument()
    expect(sent).toEqual([{ name: 'Ayşe', email: 'ayse@example.com', message: 'Merhaba', locale: 'tr', turnstileToken: 'tok' }])
  })

  it('a failure keeps the form and says why', async () => {
    const { user } = mount(() => Promise.resolve(Response.json({ ok: false, error: 'RateLimitExceeded' }, { status: 429 })))
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Mesajı gönder' }))
    expect(await screen.findByText('Bağlantından çok fazla mesaj geldi. Bir saat sonra yeniden dene.')).toBeInTheDocument()
    expect(screen.getByLabelText('Ad soyad')).toHaveValue('Ayşe')
  })
})
