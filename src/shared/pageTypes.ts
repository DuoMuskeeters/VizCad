/**
 * Data of the CMS-driven marketing pages (landing, pricing, FAQ), from `getPublicPage` (programs/cms/pagesPublic.ts)
 * to the route. Plain types: the client bundle imports this, never the server.
 */
import type { Locale } from '#/i18n/locales'
import type { SeoPage } from './cmsTypes'

export interface PageImage {
  /** Site-relative or absolute. */
  readonly url: string
  readonly width: number | null
  readonly height: number | null
  readonly alt: string
}

/** The free plan's limits (Entitlements' default plan), for the pricing skeleton (§8.1). */
export interface PlanLimits {
  readonly storageBytes: number
  readonly maxFileBytes: number
  readonly seats: number | null
  readonly guests: number | null
  readonly trashRetentionDays: number
}

export interface PublicPage {
  readonly pageKey: SeoPage
  /** The URL's locale. */
  readonly locale: Locale
  /** `locale` when the page is live there, else `en` (a closed locale renders the English fallback, §6.2). */
  readonly contentLocale: Locale
  /** Live locales per page (`en` always): hreflang, and internal links to live pages only. */
  readonly livePages: Readonly<Record<SeoPage, ReadonlyArray<Locale>>>
  /** The page's and the shared texts, resolved for `contentLocale` (resolveText). */
  readonly texts: Readonly<Record<string, string>>
  readonly seo: { readonly title: string; readonly description: string; readonly image: PageImage | null }
  readonly organization: { readonly legalName: string | null; readonly sameAs: ReadonlyArray<string>; readonly logoUrl: string | null }
  /** Pricing only. */
  readonly plan?: PlanLimits
}

export type PublicPageResult = { readonly ok: true; readonly siteOrigin: string; readonly data: PublicPage } | { readonly ok: false; readonly status: 404 | 500 }
