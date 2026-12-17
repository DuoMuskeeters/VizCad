import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../../../-server'

/** Legacy blog image URL (docs/12 rule 5): `/api/blog/image/{encodeURIComponent(r2Key)}`, `blog/` keys only. */
const image = serverRoute(
  () => import('#/server/http/entry.cms'),
  ({ handleBlogImage }, { request }, { env }) => handleBlogImage(request, env),
)

export const Route = createFileRoute('/api/blog/image/$key')({
  server: { handlers: { GET: image, HEAD: image } },
})
