// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { renderApp } from '../files/testApp'
import { SettingsPage } from './SettingsPage'

vi.mock('@tanstack/react-router', async () => (await import('../files/routerMock')).routerMock)

describe('language fallback notice (C-M2)', () => {
  it('says the app is shown in English when the chosen language has no app texts', async () => {
    const { user } = renderApp(<SettingsPage />, 'admin')
    expect(await screen.findByText('The app and the emails use this language.')).toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: 'Language' }))
    await user.click(await screen.findByRole('option', { name: 'Deutsch' }))
    expect(await screen.findByText('The app is not translated into Deutsch yet, so you see it in English.')).toBeInTheDocument()
  })
})
