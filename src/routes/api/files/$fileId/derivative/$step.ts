import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../../../-server'

/**
 * `POST /api/files/{fileId}/derivative/start|complete|failed`: the GLB derivative's presigned upload (docs/11 §2.3). Any
 * other step is the handler's 404.
 */
const derivative = serverRoute(
  () => import('#/server/http/entry.files'),
  ({ handleFiles }, { request }, { env, waitUntil }) => handleFiles(request, env, waitUntil),
)

export const Route = createFileRoute('/api/files/$fileId/derivative/$step')({
  server: { handlers: { POST: derivative } },
})
