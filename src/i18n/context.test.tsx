// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { I18nProvider, useI18n } from './context'
import type { Locale } from './locales'

const Probe = ({ next }: { next?: Locale }) => {
  const { t, locale, chosen, setLocale } = useI18n()
  return (
    <>
      <p data-testid="text">{t('upload.error.unsupported', { name: 'a$&b$`c{types}', types: 'STEP' })}</p>
      <p data-testid="locale">{`${chosen}:${locale}`}</p>
      {next ? (
        <button type="button" onClick={() => setLocale(next)}>
          pick
        </button>
      ) : null}
    </>
  )
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  document.documentElement.lang = ''
})

describe('t() (C-M1)', () => {
  it('puts user text in as written: no $& patterns, no second substitution into a value', () => {
    render(
      <I18nProvider initialLocale="en">
        <Probe />
      </I18nProvider>,
    )
    expect(screen.getByTestId('text').textContent).toBe('a$&b$`c{types} was not uploaded: this file type is not supported. Supported: STEP.')
  })
})

describe('<html lang> (C-M2)', () => {
  it('names the language the dictionary serves: English for a German choice while the app has no German text', async () => {
    localStorage.setItem('vizcad_locale', 'de')
    render(
      <I18nProvider>
        <Probe next="tr" />
      </I18nProvider>,
    )
    expect((await screen.findByText('de:en')).textContent).toBe('de:en')
    expect(document.documentElement.lang).toBe('en')
    await act(async () => screen.getByRole('button', { name: 'pick' }).click())
    expect(screen.getByTestId('locale').textContent).toBe('tr:tr')
    expect(document.documentElement.lang).toBe('tr')
  })
})
