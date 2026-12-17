import { createFileRoute } from '@tanstack/react-router'
import { allMethods, serverRoute } from '../../-server'

/** Product API: every method lands here; src/server/http/app.ts answers 404 for unknown operations and 403 for non-POST. */
const app = serverRoute(
  () => import('#/server/http/entry.app'),
  ({ handleApp }, { request }, { env, waitUntil }) => handleApp(request, env, waitUntil),
)

export const Route = createFileRoute('/api/app/$')({
  server: { handlers: allMethods(app) },
})
