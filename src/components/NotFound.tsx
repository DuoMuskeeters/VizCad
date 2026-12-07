import { EmptyState } from '#/components/ui/EmptyState'
import { FileQuestionIcon } from '#/components/staticIcons'
import { sharedLookup } from '#/i18n/marketingBase'
import { localeOfPath, localizedPath } from '#/shared/marketingRoutes'

/**
 * The root 404, in the language the URL names (K2, C-M4): code texts of `shared.*`, English elsewhere. Plain markup on
 * purpose (no Radix, no providers): it may render on any path, marketing ones included.
 */
export function NotFound({ pathname }: { pathname: string }) {
  const locale = localeOfPath(pathname)
  const t = sharedLookup(undefined, locale)
  return (
    <main lang={locale} className="mx-auto flex min-h-[60vh] max-w-lg items-center justify-center px-4 py-16">
      <EmptyState
        icon={<FileQuestionIcon aria-hidden />}
        title={t('shared.notFound.title')}
        description={t('shared.notFound.body')}
        actions={
          <a href={localizedPath(locale, '/')} className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
            {t('shared.notFound.home')}
          </a>
        }
      />
    </main>
  )
}
