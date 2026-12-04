import { createServerFn } from '@tanstack/react-start'
import type { Locale } from '#/i18n/locales'
import type { SeoPage } from '#/shared/cmsTypes'
import { markStatus } from './blog/data'

/**
 * The server function behind the CMS marketing pages. Loaded with `import()` from the route loader (pageData.ts), never
 * statically: a static import puts the server-function client into every page's entry chunk. The handler loads
 * server-only modules inside, so Effect, Drizzle and the programs never reach the client. Input is only typed here; the
 * server decodes it with Schema (http/marketingPages.ts) and answers 404 when it is invalid.
 */
const pageInput = (input: { readonly pageKey: SeoPage; readonly locale: Locale }) => input

export const loadMarketingPage = createServerFn({ method: 'GET' })
  .validator(pageInput)
  .handler(async ({ data }) => {
    const [{ env }, entry] = await Promise.all([import('cloudflare:workers'), import('#/server/http/entry.cms')])
    return markStatus(await entry.loadMarketingPage(env, data))
  })
