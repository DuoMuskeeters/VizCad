import { createFileRoute } from '@tanstack/react-router'
import { allMethods, serverRoute } from '../../-server'

/** Identity surface: every method lands here; src/server/http/auth.ts answers 404 for anything not allowlisted. */
const identity = serverRoute(
  () => import('#/server/http/entry.auth'),
  ({ handleIdentity }, { request }, { env, waitUntil }) => handleIdentity(request, env, waitUntil),
)

export const Route = createFileRoute('/api/auth/$')({
  server: { handlers: allMethods(identity) },
})
