import { createServerFn } from '@tanstack/react-start'
import type { Locale } from '#/i18n/locales'
import type { LegalKind } from '#/shared/legalTypes'
import { markStatus } from '../blog/data'

/**
 * Server function of the public legal pages (`/legal/{kind}`, `/legal/{kind}/v/{n}`). Server modules load inside the
 * handler (dynamic `import()`), so Effect and Drizzle never reach the client. The input is only typed here; the server
 * decodes it with Schema (http/legalPages.ts) and answers 404 when it is invalid. Routes load this module with
 * `import()` inside their loader, never statically (pageHeaders.ts, docs/12 §7.5).
 */
const legalInput = (input: { readonly kind: LegalKind; readonly locale: Locale; readonly version?: number }) => input

export const loadLegal = createServerFn({ method: 'GET' })
  .validator(legalInput)
  .handler(async ({ data }) => {
    const [{ env }, entry] = await Promise.all([import('cloudflare:workers'), import('#/server/http/entry.cms')])
    return markStatus(await entry.loadLegal(env, data))
  })
