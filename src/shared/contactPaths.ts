import type { Locale } from '#/i18n/locales'
import type { ContactFailure } from './contact'
import { localizedPath } from './marketingRoutes'

/**
 * Result pages of the contact form for visitors without JS (the endpoint answers their plain form POST with a 303 here).
 * Not marketing paths: never edge cached, `noindex`, so the `?reason=` query is read.
 */
export const contactSentPath = (locale: Locale) => localizedPath(locale, '/contact/sent')
export const contactFailedPath = (locale: Locale, reason: ContactFailure) => `${localizedPath(locale, '/contact/failed')}?reason=${reason}`
