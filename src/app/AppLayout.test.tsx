// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '../components/ui/test-utils'
import { DisabledNavItem } from './AppLayout'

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
