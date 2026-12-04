import { type ContactFailure, contactFailures } from '#/shared/contact'
import type { PublicPageResult } from '#/shared/pageTypes'

/**
 * Route options of the contact result pages (`/contact/sent`, `/contact/failed`). Route `head`, `headers` and
 * `validateSearch` stay in the client entry chunk, so this module imports no component and no text registry (docs/12
 * "Pazarlama JS bütçesi").
 */

/** Never cached at the edge, never indexed. */
export const RESULT_HEADERS = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } as const

export const reasonOf = (value: unknown): ContactFailure => ((contactFailures as ReadonlyArray<unknown>).includes(value) ? (value as ContactFailure) : 'unavailable')

/** The CMS title of the result when the page data loaded, else the English default; always `noindex`. */
export const resultHead = (result: PublicPageResult | undefined, key: 'contact.sent.title' | 'contact.failed.title', fallback: string) => ({
  meta: [{ title: (result?.ok === true ? result.data.texts[key] : undefined) ?? fallback }, { name: 'robots', content: 'noindex, nofollow' }],
})
