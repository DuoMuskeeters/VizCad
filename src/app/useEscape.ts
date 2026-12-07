import { useEffect, useRef } from 'react'

/**
 * Escape closes one layer at a time (C-M7). While `active`, a window Escape calls `onEscape`, unless something already
 * handled it: Radix layers (menus, dialogs, popovers) close themselves on Escape in a capture listener and call
 * `preventDefault`, so the studio's tool card or phone sheet underneath stays open. The only Escape listener in the app.
 */
export const useEscape = (active: boolean, onEscape: () => void) => {
  const handler = useRef(onEscape)
  handler.current = onEscape
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) handler.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])
}
