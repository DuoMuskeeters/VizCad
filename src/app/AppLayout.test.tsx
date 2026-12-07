// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '../components/ui/test-utils'
import { AppShell } from '#/components/ui/AppShell'
import { DisabledNavItem, SidebarSwitcher } from './AppLayout'

vi.mock('@tanstack/react-router', async () => ({ ...(await import('./files/routerMock')).routerMock, Outlet: () => null, useLocation: () => ({ pathname: '/app' }) }))

describe('blocked sidebar entry (C-M6)', () => {
  it('is focusable, aria-disabled, described by its reason, and shows the reason when tapped', async () => {
    render(
      <ul>
        <DisabledNavItem icon={null} label="Activity" reason="Only owners and admins see the activity." />
      </ul>,
    )
    const item = screen.getByRole('button', { name: 'Activity' })
    expect(item.getAttribute('aria-disabled')).toBe('true')
    expect(item).toHaveAccessibleDescription('Only owners and admins see the activity.')
    await userEvent.click(item)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Only owners and admins see the activity.')
  })
})

describe('mobile drawer (L6)', () => {
  it('closes when a workspace is chosen from the switcher inside it', async () => {
    const user = userEvent.setup()
    const onSwitch = vi.fn()
    const workspaces = [
      { id: 'a', name: 'Personal', subtitle: 'Personal' },
      { id: 'b', name: 'Demir Makina', subtitle: 'Admin' },
    ]
    render(
      <AppShell menuLabel="Menu" skipLabel="Skip" mobileBar={null} sidebar={<SidebarSwitcher workspaces={workspaces} value="a" onSwitch={onSwitch} onCreate={() => {}} />}>
        <p>page</p>
      </AppShell>,
    )
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    const drawer = await screen.findByRole('dialog', { name: 'Menu' })
    await user.click(within(drawer).getByRole('button', { name: /Personal/ }))
    await user.click(await screen.findByRole('menuitemradio', { name: /Demir Makina/ }))
    expect(onSwitch).toHaveBeenCalledWith('b')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument())
  })
})
