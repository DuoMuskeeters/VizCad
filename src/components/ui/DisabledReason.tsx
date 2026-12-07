import { useId, useState, type MouseEvent, type ReactElement } from 'react'
import { Tooltip } from './Tooltip'

/**
 * "Disabled + reason" (docs/03 §1, C-M6) for any interactive element: it stays focusable and `aria-disabled`, the reason
 * is its accessible description, and a click or tap shows the reason in a tooltip (touch has no hover or `title`).
 * `reason` undefined means the element is enabled and nothing changes. Button, SelectionBarAction and the app's
 * blocked nav items all use this one mechanism.
 */
export const useDisabledReason = (reason: string | undefined) => {
  const id = useId()
  const [open, setOpen] = useState(false)
  const blocked = reason !== undefined
  return {
    blocked,
    /** Spread on the element. */
    props: blocked ? { 'aria-disabled': true, 'aria-describedby': id } : {},
    /** The click handler: blocked, it only shows the reason. */
    guard:
      <E extends Element>(onClick?: (event: MouseEvent<E>) => void) =>
      (event: MouseEvent<E>) => {
        if (blocked) {
          event.preventDefault()
          setOpen(true)
          return
        }
        onClick?.(event)
      },
    /** Wraps the element with the tooltip and the screen-reader description. */
    wrap: (element: ReactElement, side?: 'top' | 'right' | 'bottom' | 'left') =>
      blocked ? (
        <>
          <Tooltip content={reason} open={open} onOpenChange={setOpen} {...(side ? { side } : {})}>
            {element}
          </Tooltip>
          <span id={id} className="sr-only">
            {reason}
          </span>
        </>
      ) : (
        element
      ),
  }
}
