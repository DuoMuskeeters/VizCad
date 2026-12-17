import { createFileRoute } from '@tanstack/react-router'
import { allMethods, serverRoute } from '../-server'

/** Contact form endpoint (src/server/http/contact.ts). Every method lands here; anything but POST is a 403 (CSRF boundary). */
const contact = serverRoute(
  () => import('#/server/http/entry.contact'),
  ({ handleContact }, { request }, { env }) => handleContact(request, env),
)

export const Route = createFileRoute('/api/contact')({
  server: { handlers: allMethods(contact) },
})
