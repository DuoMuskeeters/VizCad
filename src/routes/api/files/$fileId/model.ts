import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../../-server'

/** `GET /api/files/{fileId}/model`: the file's bytes for the 3D viewer (docs/11 §2.4): audited as a preview, not a download. */
const model = serverRoute(
  () => import('#/server/http/entry.files'),
  ({ handleFiles }, { request }, { env, waitUntil }) => handleFiles(request, env, waitUntil),
)

export const Route = createFileRoute('/api/files/$fileId/model')({
  server: { handlers: { GET: model } },
})
