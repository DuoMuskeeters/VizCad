import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../-server'

/** Legacy `/author/{userId}` (dead link in old JSON-LD) → `/authors/{slug}` or `/blog` (docs/12 §6.9). */
const redirect = serverRoute(
  () => import('#/server/http/entry.cms'),
  ({ handleLegacyAuthor }, { request }, { env }) => handleLegacyAuthor(request, env),
)

export const Route = createFileRoute('/author/$userId')({
  server: { handlers: { GET: redirect, HEAD: redirect } },
})
