import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from './-server'

/** robots.txt from code (src/server/cms/robots.ts): production opens marketing and blog, everything else disallows all. */
export const Route = createFileRoute('/robots.txt')({
  server: {
    handlers: {
      GET: serverRoute(
        () => import('#/server/http/entry.cms'),
        ({ handleSeoFile }, { request }, { env }) => handleSeoFile(request, env, { kind: 'robots' }),
      ),
    },
  },
})
