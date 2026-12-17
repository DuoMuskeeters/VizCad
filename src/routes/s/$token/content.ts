import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../-server'

/** `GET /s/{token}/content`: a download link's bytes (docs/09 §3.1). No session; the token and the password proof are the credential. */
const content = serverRoute(
  () => import('#/server/http/entry.share'),
  ({ handleShare }, { request }, { env, waitUntil }) => handleShare(request, env, waitUntil),
)

export const Route = createFileRoute('/s/$token/content')({
  server: { handlers: { GET: content } },
})
