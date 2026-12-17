import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../../-server'

/** `GET` serves the thumbnail; `POST` stores one (PNG or WebP, at most 1 MiB; docs/09 §3.1). */
const thumbnail = serverRoute(
  () => import('#/server/http/entry.files'),
  ({ handleFiles }, { request }, { env, waitUntil }) => handleFiles(request, env, waitUntil),
)

export const Route = createFileRoute('/api/files/$fileId/thumbnail')({
  server: { handlers: { GET: thumbnail, POST: thumbnail } },
})
