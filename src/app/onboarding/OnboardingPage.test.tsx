// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '../../components/ui/test-utils'
import { UiProvider } from '#/components/ui/UiProvider'
import { I18nProvider } from '#/i18n'
import { fixtureFetch } from '../fixture'
import { failure } from '../files/testApp'
import { RequireSession, SessionProvider } from '../session'
import { WorkspaceProvider } from '../workspace'
import { OnboardingFlow } from './OnboardingPage'

vi.mock('@tanstack/react-router', async () => (await import('../files/routerMock')).routerMock)

describe('onboarding when the workspace list fails (C-M8)', () => {
  it('says so with a retry instead of a blank page, and continues once the list loads', async () => {
    const inner = fixtureFetch('newuser')
    let failing = true
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (failing && url === '/api/app/listMyWorkspaces') return failure(503, 'Unavailable')
      return inner(input, init)
    }) as typeof fetch
    render(
      <I18nProvider initialLocale="en">
        <UiProvider>
          <SessionProvider fetcher={fetcher}>
            <RequireSession>
              <WorkspaceProvider>
                <OnboardingFlow />
              </WorkspaceProvider>
            </RequireSession>
          </SessionProvider>
        </UiProvider>
      </I18nProvider>,
    )
    expect(await screen.findByText('Could not load this page')).toBeInTheDocument()
    failing = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('radio', { name: /company/i })).toBeInTheDocument()
  })
})
