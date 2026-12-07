import type { ReactNode } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { Logo } from '#/components/ui/Logo'
import type { Locale } from '#/i18n/locales'
import type { MarketingTexts } from '#/i18n/marketing'
import { sharedLookup } from '#/i18n/marketingBase'
import type { SeoPage } from '#/shared/cmsTypes'
import { blogLocales, localeOfPath, localizedPath, pagePaths, paths } from '#/shared/marketingRoutes'
import { LanguageLinks, LanguageMenu } from './LanguageSwitcher'

/** Live locales per page (`getPublicPage`): a link goes to the page in this locale only when it is live there. */
export type LivePages = Readonly<Record<SeoPage, ReadonlyArray<Locale>>>

interface ShellProps {
  readonly children: ReactNode
  /** The page's live locales and paths for the language switcher (posts have a slug per locale). */
  readonly alternates?: Readonly<Partial<Record<Locale, string>>>
  /** Resolved `shared.*` texts (CMS). Without them (blog pages) the code texts of the URL's locale are used. */
  readonly texts?: MarketingTexts
  readonly livePages?: LivePages
  /** The language of the content when it is not the URL's (a closed locale renders English, docs/12 §6.2). */
  readonly contentLocale?: Locale
}

/**
 * Marketing page frame (top bar and footer). Identical for every visitor: it never reads cookies or the session, so
 * the edge-cached HTML is the same for signed-in and anonymous people (docs/12 §7.1). Links between marketing pages
 * are full page loads (plain anchors), so every navigation is served from the edge cache. The language menu (header)
 * and the language links (footer) go to the same page in another locale; other internal links go to a page in this
 * locale only when it is live there, else to the English page (§6.2: closed pages get no internal links).
 * Placeholder look until the landing design (6f).
 */
export function MarketingShell({ children, alternates, texts, livePages, contentLocale }: ShellProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const locale = localeOfPath(pathname)
  const t = sharedLookup(texts, locale)
  const home = localizedPath(locale, '/')
  const pageHref = (page: SeoPage) => localizedPath(livePages?.[page].includes(locale) === true ? locale : 'en', pagePaths[page])
  const linkBase = 'inline-flex min-h-11 items-center whitespace-nowrap rounded-md text-sm text-text-2 hover:bg-hover hover:text-text'
  const link = `${linkBase} px-3`
  const switcher = alternates === undefined ? {} : { alternates }
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-text">
      <header className="border-b border-line">
        <nav aria-label={t('shared.nav.label')} className="mx-auto flex max-w-5xl items-center justify-between gap-1 px-4 py-2 sm:gap-2">
          <a href={home} className="inline-flex min-h-11 items-center">
            <Logo />
          </a>
          {/* Tight below `sm`: logo, language, sign in and start free must fit 320 px with the 16 px gutters. */}
          <div className="flex items-center gap-0.5 sm:gap-1">
            <LanguageMenu {...switcher} />
            <a href="/sign-in" className={`${linkBase} px-2 sm:px-3`}>
              {t('shared.nav.signIn')}
            </a>
            <a href="/sign-up" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-md bg-accent px-2 text-sm sm:px-3 font-medium text-on-accent hover:bg-accent-hover">
              {t('shared.nav.startFree')}
            </a>
          </div>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10" {...(contentLocale !== undefined && contentLocale !== locale ? { lang: contentLocale } : {})}>
        {children}
      </main>
      <footer className="border-t border-line">
        <nav aria-label={t('shared.footer.label')} className="mx-auto flex max-w-5xl flex-wrap gap-x-1 px-4 pt-4 text-sm">
          <a href={pageHref('pricing')} className={link}>
            {t('shared.footer.pricing')}
          </a>
          <a href={pageHref('faq')} className={link}>
            {t('shared.footer.faq')}
          </a>
          <a href={paths.blogList(blogLocales.includes(locale) ? locale : 'en')} className={link}>
            {t('shared.footer.blog')}
          </a>
          <a href={pageHref('contact')} className={link}>
            {t('shared.footer.contact')}
          </a>
        </nav>
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-sm text-text-3">
          <LanguageLinks {...switcher} />
        </div>
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 pb-4 text-sm text-text-3">
          <span>© VizCad</span>
          <div className="flex flex-wrap gap-1">
            <a href="/legal/privacy" className={link}>
              {t('shared.footer.privacy')}
            </a>
            <a href="/legal/terms" className={link}>
              {t('shared.footer.terms')}
            </a>
            <a href="/legal/cookies" className={link}>
              {t('shared.footer.cookies')}
            </a>
            <a href={paths.legal('tr', 'kvkk')} hrefLang="tr" className={link}>
              {t('shared.footer.kvkk')}
            </a>
          </div>
        </div>
      </footer>
    </div>
  )
}
