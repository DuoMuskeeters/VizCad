import { useCallback, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useToast } from '#/components/ui/Toast'
import { useI18n } from '#/i18n'
import { useSession } from './session'

/**
 * The only way to sign out (C-H2): the sign-in page opens only after the server confirmed the session is gone. A failed
 * request keeps the page, says the person is still signed in, and offers a retry, so nobody leaves a shared computer
 * believing they signed out. `next` is where the sign-in page sends the next person (the invitation page keeps it).
 */
export const useSignOut = (next?: string) => {
  const { endSession } = useSession()
  const navigate = useNavigate()
  const { toast } = useToast()
  const { t } = useI18n()
  const [pending, setPending] = useState(false)

  const signOut = useCallback(async (): Promise<void> => {
    setPending(true)
    const result = await endSession()
    // Pending stays on while the sign-in page loads.
    if (result.ok) return void navigate({ to: '/sign-in', search: { next } })
    setPending(false)
    toast({ title: t('app.signOut.failed'), tone: 'danger', action: { label: t('common.retry'), onClick: () => void signOut() } })
  }, [endSession, navigate, next, t, toast])

  return { signOut, pending }
}
