import { createFileRoute } from '@tanstack/react-router'
import { allMethods, serverRoute } from '../../-server'

/** Admin CMS API: every method lands here; src/server/http/cms.ts answers 404 for unknown operations and 403 for non-POST. */
const cms = serverRoute(
  () => import('#/server/http/entry.cmsAdmin'),
  ({ handleCms }, { request }, { env }) => handleCms(request, env),
)

export const Route = createFileRoute('/api/cms/$')({
  server: { handlers: allMethods(cms) },
})
