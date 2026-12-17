import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../../-server'

/** `GET` reads the scene record, `POST` writes it (docs/11 §3; `preview` to read, `edit` to write). */
const scene = serverRoute(
  () => import('#/server/http/entry.files'),
  ({ handleFiles }, { request }, { env, waitUntil }) => handleFiles(request, env, waitUntil),
)

export const Route = createFileRoute('/api/files/$fileId/scene')({
  server: { handlers: { GET: scene, POST: scene } },
})
