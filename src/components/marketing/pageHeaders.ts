import { NO_STORE_HEADER } from '#/shared/marketingRoutes'

/**
 * Response headers of a marketing page from its loader result. Only a 200 page may be stored at the edge for a day.
 * A 404 is never stored anyway (isCacheable); 410, 500 and a page without the site origin (no canonical) opt out.
 *
 * Its own module on purpose: route `headers`/`loader`/`head` stay in the client entry chunk, so they must not import
 * the server function modules (`data.ts`, `siteInfo.ts`) statically. Those pull the server-function client and its
 * serializer (~13 KB gzip) into every page; loaders import them with `import()` instead (docs/12 §7.5).
 */
export const pageHeaders = (result: { readonly ok: boolean } | undefined): Record<string, string> =>
  result?.ok === true ? {} : { [NO_STORE_HEADER]: '1', 'cache-control': 'no-store' }
