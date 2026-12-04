import { Suspense, lazy, type ReactNode } from 'react'
import { HeadContent, Outlet, Scripts, createRootRoute, useRouterState } from '@tanstack/react-router'
import appCss from '../styles.css?url'
import type { Locale } from '#/i18n/locales'
import { isMarketingPath, localeOfPath } from '#/shared/marketingRoutes'
import { EmptyState } from '#/components/ui/EmptyState'
import { FileQuestionIcon } from '#/components/staticIcons'

// App-only providers (text dictionaries, Radix toasts) load lazily: everything this file imports statically is in the
// client entry chunk of every page, and marketing pages must stay ≤ 120 KB gzip JS (docs/12 §7.5, pnpm size:marketing).
const AppProviders = lazy(() => import('#/components/AppProviders'))

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      // Never disable zoom (CLAUDE.md, UI non-negotiables).
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      // Match --color-bg in design/tokens.css (light / dark).
      { name: 'theme-color', content: '#ffffff', media: '(prefers-color-scheme: light)' },
      { name: 'theme-color', content: '#0e141c', media: '(prefers-color-scheme: dark)' },
      { title: 'VizCad' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/vizcad-logo.ico' },
      { rel: 'icon', type: 'image/png', href: '/vizcad-logo-192.png', sizes: '192x192' },
      { rel: 'apple-touch-icon', href: '/vizcad-logo-192.png' },
      { rel: 'manifest', href: '/manifest.json' },
    ],
  }),
  component: RootComponent,
  notFoundComponent: RootNotFound,
  shellComponent: RootDocument,
})

const usePathname = () => useRouterState({ select: (state) => state.location.pathname })

/**
 * The locale a marketing URL names (`/tr/...`), or undefined elsewhere. On marketing pages the URL decides the language
 * (K2): the app's stored preference must not switch the page or `<html lang>` after hydration.
 */
const useUrlLocale = (): Locale | undefined => {
  const pathname = usePathname()
  return isMarketingPath(pathname) ? localeOfPath(pathname) : undefined
}

/**
 * Marketing pages render without the app's providers: they use no app texts (their texts come from the CMS) and no
 * toasts. Their links are full page loads, so a visitor never moves between the two trees inside one document.
 */
function RootComponent() {
  if (isMarketingPath(usePathname())) return <Outlet />
  return (
    <Suspense fallback={null}>
      <AppProviders>
        <Outlet />
      </AppProviders>
    </Suspense>
  )
}

/** Plain markup on purpose (no Radix button, no providers): it may render on any path, marketing ones included. */
function RootNotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg items-center justify-center px-4 py-16">
      <EmptyState
        icon={<FileQuestionIcon aria-hidden />}
        title="Bu sayfa yok"
        description="Aradığın sayfa kaldırılmış, adı değiştirilmiş ya da geçici olarak kullanılamıyor olabilir."
        actions={
          <a href="/" className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
            Ana sayfaya dön
          </a>
        }
      />
    </main>
  )
}

function RootDocument({ children }: { children: ReactNode }) {
  // Server-rendered with the URL's locale on marketing pages (docs/12 §6.1); the app sets it from its preference.
  const lang = useUrlLocale() ?? 'en'
  return (
    <html lang={lang}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
