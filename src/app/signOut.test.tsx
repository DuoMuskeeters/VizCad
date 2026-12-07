// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { failure, renderApp } from './files/testApp'
import { navigate } from './files/routerMock'
import { SettingsPage } from './settings/SettingsPage'

vi.mock('@tanstack/react-router', async () => (await import('./files/routerMock')).routerMock)

beforeEach(() => navigate.mockReset())

describe('sign-out (C-H2)', () => {
  it('stays on the page and offers a retry when the server did not end the session, then leaves once it did', async () => {
    let attempts = 0
    const { user } = renderApp(<SettingsPage />, 'admin', (path) => {
      if (path !== '/api/auth/sign-out') return undefined
      attempts += 1
      return attempts === 1 ? failure(503, 'Unavailable') : undefined
    })
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await screen.findByText(/You are still signed in/)).toBeInTheDocument()
    expect(navigate).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Sign out' }).getAttribute('aria-busy')).not.toBe('true')

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/sign-in', search: { next: undefined } }))
    expect(attempts).toBe(2)
  })

  it('is posted only from the session (useSignOut is the one way to sign out)', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
      })
    const posting = files('src')
      .filter((path) => !path.endsWith('routeTree.gen.ts'))
      .filter((path) => readFileSync(path, 'utf8').includes("'/sign-out'"))
      .filter((path) => !/src\/(app\/session\.tsx|app\/fixture\.ts|server\/)/.test(path))
    expect(posting).toEqual([])
  })
})
