import { createServerFn } from '@tanstack/react-start'

/**
 * The site origin a marketing page's head needs (canonical, hreflang, JSON-LD), from AppConfig on the server. Page
 * routes call it in their loader through `import()` (pageHeaders.ts); server-only modules load inside the handler, so
 * they never reach the client bundle. Without the site origin the page has no canonical and is not cached (pageHeaders).
 */
export const loadSite = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ env }, { loadSiteInfo }] = await Promise.all([import('cloudflare:workers'), import('#/server/http/entry.cms')])
  return loadSiteInfo(env)
})
