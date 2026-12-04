import type { ReactNode } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { resolveTexts, textLookup } from '#/i18n/marketing'
import type { PublicPage } from '#/shared/pageTypes'
import { localeOfPath } from '#/shared/marketingRoutes'
import { MarketingShell } from './MarketingShell'
import { pageAlternates } from './pageData'

/** A CMS page in the marketing frame: shared texts, live-aware links and the language of its content. */
export function CmsPage({ page, children }: { page: PublicPage; children: ReactNode }) {
  return (
    <MarketingShell alternates={pageAlternates(page)} texts={page.texts} livePages={page.livePages} contentLocale={page.contentLocale}>
      {children}
    </MarketingShell>
  )
}

/** A page whose data did not load (the response is a 500, never cached). Code texts of the URL's locale. */
export function CmsPageFailed() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const t = textLookup(resolveTexts(['shared'], localeOfPath(pathname), []))
  return (
    <MarketingShell>
      <div className="flex min-h-[50dvh] max-w-[40rem] flex-col justify-center gap-3">
        <h1 className="font-heading text-2xl tracking-heading text-text">{t('shared.error.title')}</h1>
        <p className="text-lg text-text-2">{t('shared.error.body')}</p>
      </div>
    </MarketingShell>
  )
}

/** The page title block every CMS page starts with. */
export function CmsHeader({ title, lead }: { title: string; lead?: string }) {
  return (
    <header className="flex max-w-[40rem] flex-col gap-3">
      <h1 className="font-heading text-3xl tracking-heading text-text sm:text-4xl">{title}</h1>
      {lead !== undefined && lead !== '' && <p className="text-lg text-text-2">{lead}</p>}
    </header>
  )
}
