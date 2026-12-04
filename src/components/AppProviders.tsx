import type { ReactNode } from 'react'
import { UiProvider } from '#/components/ui/UiProvider'
import { I18nProvider } from '#/i18n'

/**
 * Providers of every page outside the marketing space (app, auth, admin, share links): the app's text dictionaries
 * and toasts (Radix). The root route loads this module lazily, so marketing pages never download it (docs/12 §7.5).
 */
export default function AppProviders({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <UiProvider>{children}</UiProvider>
    </I18nProvider>
  )
}
