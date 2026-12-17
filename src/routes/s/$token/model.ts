import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../-server'

/** `GET /s/{token}/model`: the shared 3D viewer's bytes (docs/11 §2.4), audited as a preview. No session; the token and the password proof are the credential. */
const model = serverRoute(
  () => import('#/server/http/entry.share'),
  ({ handleShare }, { request }, { env, waitUntil }) => handleShare(request, env, waitUntil),
)

export const Route = createFileRoute('/s/$token/model')({
  server: { handlers: { GET: model } },
})
