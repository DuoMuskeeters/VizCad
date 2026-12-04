/**
 * Legal documents (docs/12 §1.3 `legal_documents`, §8.2, Faz 6e): the shapes the public pages, the admin screen and the
 * server programs share. Types and plain constants only: no `effect`, no server code, so client chunks can import it.
 * Dates are Unix seconds.
 */
import { LOCALES, type Locale } from '#/i18n/locales'
import { type LegalKind, legalKinds } from './marketingRoutes'

export { type LegalKind, legalKinds }

/** Locales a document exists in: `kvkk` (Turkish law 6698, art. 10) only in `tr`, the rest in every locale. */
export const legalLocalesOf = (kind: LegalKind): ReadonlyArray<Locale> => (kind === 'kvkk' ? ['tr'] : LOCALES)

export const isLegalKind = (value: string): value is LegalKind => (legalKinds as ReadonlyArray<string>).includes(value)

/**
 * Documents whose text names the data controller: they cannot be published while `legal.controller` is unset (K10,
 * Q9). Any other document that uses a controller placeholder is held back the same way.
 */
export const CONTROLLER_KINDS: ReadonlyArray<LegalKind> = ['privacy', 'kvkk']

/**
 * Request header of the sign-up call with the interface language the visitor saw the legal links in (the app keeps it
 * in local storage, the server cannot read that). Google sign-up has no such call: `Accept-Language` decides there.
 */
export const SIGNUP_LOCALE_HEADER = 'x-vizcad-locale'

/** The documents a sign-up accepts (docs/12 §8.3): one `legal_acceptances` row per document in force. */
export const ACCEPTED_AT_SIGNUP: ReadonlyArray<LegalKind> = ['terms', 'privacy']

/**
 * Field limits. `contentMd` is in UTF-8 bytes and matches the posts' CPU gate (docs/12 §7.5: rendering runs inside the
 * publish request on the Free plan's 10 ms budget).
 */
export const LEGAL_LIMITS = { title: 160, changeSummary: 500, contentMd: 20 * 1024 } as const

/** Earliest and latest effective date the editor accepts (Unix seconds): 2020-01-01 .. 2100-01-01. */
export const EFFECTIVE_RANGE = { min: 1_577_836_800, max: 4_102_444_800 } as const

export interface LegalTocEntry {
  readonly depth: number
  readonly id: string
  readonly text: string
}

export interface LegalVersionSummary {
  readonly version: number
  readonly effectiveAt: number
  readonly publishedAt: number
  readonly changeSummary: string | null
}

/** One public legal page (`/legal/{kind}` or `/legal/{kind}/v/{n}`). */
export interface LegalDocumentView {
  readonly kind: LegalKind
  /** The URL's locale. */
  readonly locale: Locale
  /** The text's locale: the URL's, or `en` when the document has no version in the URL's locale yet (§6.2). */
  readonly contentLocale: Locale
  readonly version: number
  readonly title: string
  /** The page's meta description (code text in `contentLocale`, shared/legalTitles.ts). */
  readonly description: string
  /** Rendered and made safe when the version was published (server/cms/markdown.ts); printed as is. */
  readonly contentHtml: string
  readonly toc: ReadonlyArray<LegalTocEntry>
  readonly effectiveAt: number
  readonly publishedAt: number
  readonly changeSummary: string | null
  /** Every published version of this document in `contentLocale`, newest first (the current one included). */
  readonly versions: ReadonlyArray<LegalVersionSummary>
  /** Locales with their own published version → that locale's path (hreflang, language switcher). */
  readonly alternates: Readonly<Partial<Record<Locale, string>>>
  /** Documents readable in the URL's locale (own version or English fallback), for the page's document list. */
  readonly documents: ReadonlyArray<LegalKind>
  /** The `/v/{n}` archive page: noindex, no document list. */
  readonly archived: boolean
}

export type LegalPageResult =
  | { readonly ok: true; readonly siteOrigin: string; readonly data: LegalDocumentView }
  | { readonly ok: false; readonly status: 404 | 500 }

// ---------------------------------------------------------------------------------------------------------------------
// Admin

/** The unpublished next version of a document (one at a time per document and locale). */
export interface AdminLegalDraft {
  readonly id: string
  readonly kind: LegalKind
  readonly locale: Locale
  readonly version: number
  readonly title: string
  readonly contentMd: string
  readonly changeSummary: string | null
  readonly effectiveAt: number
  readonly createdAt: number
  /** The text still carries the DRAFT marker: publishing is refused until it is removed (after legal review). */
  readonly marked: boolean
  /** The text uses controller placeholders, or the document always names the controller. */
  readonly needsController: boolean
}

export interface AdminLegalDoc {
  readonly kind: LegalKind
  readonly locale: Locale
  /** Published versions, newest first. */
  readonly versions: ReadonlyArray<LegalVersionSummary>
  readonly draft: AdminLegalDraft | null
}

export interface AdminLegalList {
  readonly docs: ReadonlyArray<AdminLegalDoc>
  /** `legal.controller` is set (Settings): without it `privacy` and `kvkk` cannot be published. */
  readonly controllerSet: boolean
}

export interface LegalPreview {
  readonly title: string
  readonly contentHtml: string
  readonly toc: ReadonlyArray<LegalTocEntry>
  readonly version: number
  readonly effectiveAt: number
  /** Placeholders shown as they will be filled (the controller), or left as is when it is unset. */
  readonly controllerFilled: boolean
}

export interface LegalPublished {
  readonly path: string
  readonly version: number
  readonly purgeTargets: number
  readonly purge: { readonly done: number; readonly failed: number; readonly dropped: number; readonly queued: number; readonly calls: number } | null
}
