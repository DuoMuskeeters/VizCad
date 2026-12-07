// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '../components/ui/test-utils'
import { Dialog, DialogContent, DialogTrigger } from '#/components/ui/Dialog'
import { useEscape } from './useEscape'

/** A studio-like screen: a tool card that Escape closes, and a dialog opened over it. */
const Studio = () => {
  const [card, setCard] = useState(true)
  useEscape(card, () => setCard(false))
  return (
    <>
      {card ? <p>Measure card</p> : null}
      <Dialog>
        <DialogTrigger>Share</DialogTrigger>
        <DialogContent title="Share" closeLabel="Close">
          <p>body</p>
        </DialogContent>
      </Dialog>
    </>
  )
}

describe('useEscape (C-M7)', () => {
  it('an Escape that closes a dialog leaves the tool card open; the next Escape closes the card', async () => {
    const user = userEvent.setup()
    render(<Studio />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('Measure card')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByText('Measure card')).not.toBeInTheDocument()
  })

  it('is the only window keydown listener in the app', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
      })
    const listening = files('src/app').filter((path) => !path.endsWith('useEscape.ts') && readFileSync(path, 'utf8').includes("addEventListener('keydown'"))
    expect(listening).toEqual([])
  })
})
