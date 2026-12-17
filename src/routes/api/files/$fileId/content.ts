import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../../-server'

/** `GET /api/files/{fileId}/content?v=`: the file's bytes for a member, through the Worker (docs/09 §3.1). */
const content = serverRoute(
  () => import('#/server/http/entry.files'),
  ({ handleFiles }, { request }, { env, waitUntil }) => handleFiles(request, env, waitUntil),
)

export const Route = createFileRoute('/api/files/$fileId/content')({
  server: { handlers: { GET: content } },
})
