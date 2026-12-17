import { createFileRoute } from '@tanstack/react-router'
import { isLocale, type Locale } from '#/i18n/locales'
import { serverRoute } from '../-server'

const sitemap = serverRoute(
  () => import('#/server/http/entry.cms'),
  ({ handleSeoFile }, { request, locale }: { readonly request: Request; readonly locale: Locale }, { env }) =>
    handleSeoFile(request, env, { kind: 'sitemap', locale }),
)

/** One sitemap per locale (docs/12 §6.4). Unknown locales are 404 here; locales without a sitemap are 404 in the program. */
export const Route = createFileRoute('/sitemaps/{$locale}.xml')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        if (!isLocale(params.locale)) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
        return sitemap({ request, locale: params.locale })
      },
    },
  },
})
