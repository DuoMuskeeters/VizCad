import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from './-server'

/** `/llms.txt` (docs/12 §6.6): English summary, product pages, the newest posts, the locale home pages. */
export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: serverRoute(
        () => import('#/server/http/entry.cms'),
        ({ handleSeoFile }, { request }, { env }) => handleSeoFile(request, env, { kind: 'llms' }),
      ),
    },
  },
})
