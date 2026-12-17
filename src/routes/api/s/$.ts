import { createFileRoute } from '@tanstack/react-router'
import { allMethods, serverRoute } from '../../-server'

/** Link page data: `POST /api/s/resolve` and `POST /api/s/password` (docs/09 §4). Every method lands here; src/server/http/share.ts answers 404 or 403 for the rest. */
const share = serverRoute(
  () => import('#/server/http/entry.share'),
  ({ handleShare }, { request }, { env, waitUntil }) => handleShare(request, env, waitUntil),
)

export const Route = createFileRoute('/api/s/$')({
  server: { handlers: allMethods(share) },
})
