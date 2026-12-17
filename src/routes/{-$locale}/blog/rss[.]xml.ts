import { createFileRoute } from '@tanstack/react-router'
import type { Locale } from '#/i18n/locales'
import { serverRoute } from '../../-server'

/** `/blog/rss.xml` (docs/12 §6.7). Locales outside blogLocales answer 404 in the program (never cached). */
export const Route = createFileRoute('/{-$locale}/blog/rss.xml')({
  server: {
    handlers: {
      GET: serverRoute(
        () => import('#/server/http/entry.cms'),
        ({ handleSeoFile }, { request, params }: { readonly request: Request; readonly params: { readonly locale?: Locale } }, { env }) =>
          handleSeoFile(request, env, { kind: 'rss', locale: params.locale ?? 'en' }),
      ),
    },
  },
})
