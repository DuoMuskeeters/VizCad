import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from './-server'

/** The sitemap index (docs/12 §6.4). The legacy `/sitemap.xml` address Search Console knows stays the entry point. */
export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: serverRoute(
        () => import('#/server/http/entry.cms'),
        ({ handleSeoFile }, { request }, { env }) => handleSeoFile(request, env, { kind: 'sitemapIndex' }),
      ),
    },
  },
})
