import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../-server'

/** `GET /s/{token}/thumbnail`: the shared file's thumbnail (docs/09 §3.1). */
const thumbnail = serverRoute(
  () => import('#/server/http/entry.share'),
  ({ handleShare }, { request }, { env, waitUntil }) => handleShare(request, env, waitUntil),
)

export const Route = createFileRoute('/s/$token/thumbnail')({
  server: { handlers: { GET: thumbnail } },
})
