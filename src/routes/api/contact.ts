import { createFileRoute } from '@tanstack/react-router'

/** Contact form endpoint (src/server/http/contact.ts). Every method lands here; anything but POST is a 403 (CSRF boundary). */
const contact = async ({ request }: { request: Request }) => {
  // Server-only modules are loaded here so they never reach the client bundle.
  const [{ env }, { handleContact }] = await Promise.all([import('cloudflare:workers'), import('#/server/http/entry.contact')])
  return handleContact(request, env)
}

export const Route = createFileRoute('/api/contact')({
  server: {
    handlers: { GET: contact, POST: contact, PUT: contact, PATCH: contact, DELETE: contact, OPTIONS: contact, HEAD: contact },
  },
})
