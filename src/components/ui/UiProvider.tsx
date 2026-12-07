import type { ReactNode } from 'react'
import { useI18n } from '#/i18n'
import { ToastProvider } from './Toast'

/** Mount once at the app root, inside the I18nProvider: toasts, with their labels in the page's language. (Tooltips and menus need no provider.) */
export const UiProvider = ({ children }: { children: ReactNode }) => {
  const { t } = useI18n()
  return (
    <ToastProvider closeLabel={t('common.close')} regionLabel={t('common.notifications')}>
      {children}
    </ToastProvider>
  )
}
