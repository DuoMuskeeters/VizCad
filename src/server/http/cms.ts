import { Effect, type Layer, Schema } from 'effect'
import { type AppError, PermissionDenied, ResourceUnavailable, ValidationError } from '../errors'
import { decideContent } from '../permissions'
import { LOCALES } from '#/i18n/locales'
import { textGroups } from '#/i18n/marketing'
import { TEXT_DRAFTS_MAX } from '#/shared/cmsTypes'
import { legalKinds } from '#/shared/legalTypes'
import { assetUsage, deleteAsset, listAssets, updateAssetAlt, uploadAsset, uploadVariant, VARIANT } from '../programs/cms/assets'
import { deleteAuthor, listAuthors, saveAuthor } from '../programs/cms/authors'
import { clearPurges, drainPurges, listPurges, purgeSiteHost, purgeUrls, retryPurges } from '../programs/cms/cache'
import { listContactMessages } from '../programs/contact'
import { ASSET_LIMITS } from '../cms/imageInfo'
import {
  archivePost,
  createPost,
  deletePost,
  getPostAdmin,
  listPostsAdmin,
  previewDraft,
  publishTranslation,
  restorePost,
  saveDraft,
  unpublishTranslation,
  updatePostMeta,
} from '../programs/cms/posts'
import { createLegalDraft, discardLegalDraft, listLegal, previewLegal, publishLegal, saveLegalDraft } from '../programs/cms/legal'
import { listPages, publishPageSeo, savePageSeoDraft, setPageLive } from '../programs/cms/pages'
import { getSettings, saveSettings } from '../programs/cms/settings'
import { discardTextDrafts, listSiteTexts, publishTexts, saveTextDrafts } from '../programs/cms/siteTexts'
import type { Caller } from '../programs/shared'
import { AppConfig } from '../services/AppConfig'
import type { Auth } from '../services/Auth'
import type { Cache } from '../services/Cache'
import type { Db } from '../services/Db'
import type { Storage } from '../services/Storage'
import { RateLimit } from '../services/RateLimit'
import { readBinaryBody, readBody } from './body'
import { checkMutationRequest } from './csrf'
import { handle, type RequestMeta } from './respond'
import { readCaller } from './session'

export type CmsServices = Db | Auth | RateLimit | AppConfig | Cache | Storage

type Decodable = Schema.Top & { readonly DecodingServices: never }
type Fields = { readonly [key: string]: Decodable }

/** `I` is the JSON body the client sends, `O` the `data` it gets back: both only exist for `CmsApi` (type level). */
interface Operation<I = unknown, O = unknown> {
  /** Writes count against the `cmsWrite` limit (per admin and per IP) before the body is read. */
  readonly write: boolean
  /** Body cap in bytes (default 16 KiB); a post draft carries its markdown. */
  readonly maxBytes?: number
  readonly run: (body: unknown, caller: Caller) => Effect.Effect<O, AppError, CmsServices>
  readonly '~input'?: I
}

const decode = <S extends Decodable>(schema: S, body: unknown) =>
  Schema.decodeUnknownEffect(schema)(body, { onExcessProperty: 'error' }).pipe(Effect.mapError(() => new ValidationError({ message: 'invalid request body' })))

const op = <F extends Fields, O>(
  write: boolean,
  fields: F,
  run: (input: Schema.Struct<F>['Type'], caller: Caller) => Effect.Effect<O, AppError, CmsServices>,
  maxBytes?: number,
): Operation<Schema.Struct<F>['Encoded'], O> => ({
  write,
  ...(maxBytes === undefined ? {} : { maxBytes }),
  run: (body, caller) => decode(Schema.Struct(fields), body).pipe(Effect.flatMap((input) => run(input, caller))),
})

/**
 * An operation without input. `Schema.Struct({})` accepts any object (and arrays) even with `onExcessProperty: 'error'`,
 * so the body must be an object with no keys: a record whose values can never decode.
 */
const NoBody = Schema.Record(Schema.String, Schema.Never)
const noInput = <O>(write: boolean, run: () => Effect.Effect<O, AppError, CmsServices>): Operation<Record<string, never>, O> => ({
  write,
  run: (body) => decode(NoBody, body).pipe(Effect.flatMap(run)),
})

const AbsoluteUrl = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048))
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
const Locale = Schema.Literals(LOCALES)
const Revision = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))
/**
 * Loose caps at the boundary (well above the field limits): the programs check the real limits and answer
 * `TextTooLong` with the field, so the editor can show it under the field instead of a bare 400.
 */
const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max))
const OptionalText = (max: number) => Schema.NullOr(Text(max))
const DraftFields = Schema.Struct({
  slug: Text(1024),
  title: Text(1000),
  excerpt: Text(3000),
  contentMd: Text(256 * 1024),
  metaTitle: OptionalText(1000),
  metaDescription: OptionalText(3000),
  keywords: Schema.Array(Text(1000)).check(Schema.isMaxLength(100)),
  coverAlt: OptionalText(2000),
  ogAssetId: Schema.NullOr(Id),
})
/** A draft carries up to `POST_LIMITS.contentMd` of markdown (JSON escaping can double it); larger bodies are 413. */
const DRAFT_BODY_BYTES = 192 * 1024
const PostId = { postId: Id }
const AuthorTr = Schema.optionalKey(Schema.Struct({ bio: OptionalText(6000), jobTitle: OptionalText(1000) }))
const Group = Schema.Literals(textGroups)
const PageKey = Text(64)
const TextDraft = Schema.Struct({ key: Text(200), locale: Locale, value: Schema.NullOr(Text(10_000)) })
const GroupLocale = { group: Group, locale: Locale }
const Settings = {
  legalName: OptionalText(2000),
  sameAs: Schema.Array(Text(2048)).check(Schema.isMaxLength(50)),
  logoAssetId: Schema.NullOr(Id),
  contactRecipient: OptionalText(2000),
  defaultOg: Schema.Struct({
    en: Schema.optionalKey(Schema.NullOr(Id)),
    tr: Schema.optionalKey(Schema.NullOr(Id)),
    de: Schema.optionalKey(Schema.NullOr(Id)),
    es: Schema.optionalKey(Schema.NullOr(Id)),
    fr: Schema.optionalKey(Schema.NullOr(Id)),
  }),
  legalController: Schema.NullOr(Schema.Struct({ name: Text(2000), address: Text(5000), email: Text(2000) })),
}
const PurgeIds = Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))).check(Schema.isMinLength(1), Schema.isMaxLength(200))

/**
 * The cache screen's queue and purges (6a: docs/12 §3.2 `listPurges`, `drainPurges`, `purgeUrls`, plus a site hostname
 * purge), the posts (6c), authors and images (6c-2), site texts, page SEO and settings (6d), legal documents (6e).
 */
const operations = {
  listPurges: op(false, { limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))) }, (input) =>
    listPurges({ limit: input.limit ?? 50 })),
  drainPurges: noInput(true, () => drainPurges()),
  purgeUrls: op(true, { urls: Schema.Array(AbsoluteUrl).check(Schema.isMinLength(1), Schema.isMaxLength(100)) }, (input) => purgeUrls(input)),
  purgeHost: noInput(true, () => purgeSiteHost()),

  // Posts (6c).
  listPostsAdmin: op(
    false,
    {
      status: Schema.optional(Schema.Literals(['draft', 'published', 'archived'])),
      missingLocale: Schema.optional(Locale),
      q: Schema.optional(Text(200)),
      cursor: Schema.optional(Text(100)),
    },
    (input) => listPostsAdmin(input),
  ),
  getPostAdmin: op(false, PostId, (input) => getPostAdmin(input.postId)),
  createPost: op(true, { title: Text(1000) }, (input, caller) => createPost(input, caller)),
  saveDraft: op(true, { postId: Id, locale: Locale, fields: DraftFields, revision: Revision }, (input, caller) => saveDraft(input, caller), DRAFT_BODY_BYTES),
  updatePostMeta: op(
    true,
    {
      postId: Id,
      category: Text(1000),
      tags: Schema.Array(Text(1000)).check(Schema.isMaxLength(100)),
      authorId: Id,
      coverAssetId: Schema.NullOr(Id),
      removeCover: Schema.optional(Schema.Boolean),
      featured: Schema.Boolean,
      tableOfContents: Schema.Boolean,
      revision: Revision,
    },
    (input, caller) => updatePostMeta(input, caller),
  ),
  // Renders markdown (CPU): rate limited like a write.
  previewDraft: op(true, { postId: Id, locale: Locale }, (input) => previewDraft(input)),
  publishTranslation: op(true, { postId: Id, locale: Locale, revision: Revision }, (input, caller) => publishTranslation(input, caller)),
  unpublishTranslation: op(true, { postId: Id, locale: Locale, confirm: Schema.optional(Schema.Boolean) }, (input, caller) =>
    unpublishTranslation({ ...input, confirm: input.confirm ?? false }, caller)),
  archivePost: op(true, PostId, (input, caller) => archivePost(input, caller)),
  restorePost: op(true, PostId, (input, caller) => restorePost(input, caller)),
  deletePost: op(true, PostId, (input) => deletePost(input)),

  // Queue rows out of retries (6c-2, the cache screen).
  retryPurges: op(true, { ids: PurgeIds }, (input) => retryPurges(input)),
  clearPurges: op(true, { ids: PurgeIds }, (input) => clearPurges(input)),

  // Authors (6c-2).
  listAuthors: noInput(false, () => listAuthors()),
  saveAuthor: op(
    true,
    {
      authorId: Schema.optional(Id),
      userId: Id,
      name: Text(1000),
      slug: OptionalText(1024),
      avatarAssetId: Schema.NullOr(Id),
      removeAvatar: Schema.optional(Schema.Boolean),
      sameAs: Schema.Array(Text(2048)).check(Schema.isMaxLength(50)),
      translations: Schema.Struct({ en: AuthorTr, tr: AuthorTr, de: AuthorTr, es: AuthorTr, fr: AuthorTr }),
      revision: Revision,
    },
    (input) => saveAuthor(input),
  ),
  deleteAuthor: op(true, { authorId: Id }, (input) => deleteAuthor(input)),

  // Images (6c-2). The upload itself is `POST /api/cms/assets` with the image bytes (below).
  listAssets: op(false, { cursor: Schema.optional(Id) }, (input) => listAssets(input)),
  assetUsage: op(false, { assetId: Id }, (input) => assetUsage(input)),
  updateAssetAlt: op(true, { assetId: Id, alt: OptionalText(2000) }, (input) => updateAssetAlt(input)),
  deleteAsset: op(true, { assetId: Id }, (input) => deleteAsset(input)),

  // Site texts, pages and settings (6d).
  listSiteTexts: op(false, { locale: Locale, group: Schema.optional(Group) }, (input) => listSiteTexts(input)),
  saveTextDrafts: op(true, { drafts: Schema.Array(TextDraft).check(Schema.isMaxLength(TEXT_DRAFTS_MAX)) }, (input, caller) => saveTextDrafts(input, caller), 192 * 1024),
  publishTexts: op(true, GroupLocale, (input, caller) => publishTexts(input, caller)),
  discardTextDrafts: op(true, GroupLocale, (input) => discardTextDrafts(input)),
  listPages: noInput(false, () => listPages()),
  savePageSeoDraft: op(
    true,
    { pageKey: PageKey, locale: Locale, title: OptionalText(2000), description: OptionalText(3000), ogAssetId: Schema.NullOr(Id) },
    (input, caller) => savePageSeoDraft(input, caller),
  ),
  publishPageSeo: op(true, { pageKey: PageKey, locale: Locale }, (input, caller) => publishPageSeo(input, caller)),
  setPageLive: op(true, { pageKey: PageKey, locale: Locale, live: Schema.Boolean }, (input, caller) => setPageLive(input, caller)),
  getSettings: noInput(false, () => getSettings()),
  saveSettings: op(true, Settings, (input, caller) => saveSettings(input, caller)),
  // Legal documents (6e). A legal text is at most `LEGAL_LIMITS.contentMd`; the body cap leaves room for JSON escaping.
  listLegal: noInput(false, () => listLegal()),
  createLegalDraft: op(true, { kind: Schema.Literals(legalKinds), locale: Locale }, (input, caller) => createLegalDraft(input, caller)),
  saveLegalDraft: op(
    true,
    {
      id: Id,
      title: Text(1000),
      contentMd: Text(256 * 1024),
      changeSummary: OptionalText(5000),
      effectiveAt: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
    },
    (input) => saveLegalDraft(input),
    DRAFT_BODY_BYTES,
  ),
  // Renders markdown (CPU): rate limited like a write.
  previewLegal: op(true, { id: Id }, (input) => previewLegal(input)),
  publishLegal: op(true, { id: Id }, (input) => publishLegal(input)),
  discardLegalDraft: op(true, { id: Id }, (input) => discardLegalDraft(input)),
  // Contact form messages (6d-2): read only.
  listContactMessages: op(false, { page: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))) }, (input) =>
    listContactMessages({ page: input.page ?? 1 })),
} satisfies Readonly<Record<string, Operation>>

const table: Readonly<Record<string, Operation>> = operations
export const cmsOperationNames = Object.keys(operations)

/**
 * The typed contract of `POST /api/cms/<operation>` (`import type` on the client: erased, no server code ships), plus
 * the image upload `POST /api/cms/assets` (an image, or with `?variant=800&of=` its 800 px copy).
 */
export type CmsApi = {
  readonly [K in keyof typeof operations]: (typeof operations)[K] extends Operation<infer I, infer O> ? { readonly input: I; readonly output: O } : never
}
export type CmsUploadOutput = Effect.Success<ReturnType<typeof uploadAsset>>
export type CmsVariantOutput = Effect.Success<ReturnType<typeof uploadVariant>>

const PREFIX = '/api/cms/'
const UPLOAD = 'assets'
/**
 * Content types the upload takes past CSRF (none of them is CORS-safelisted, so a cross-site page cannot send one
 * without a preflight). The magic bytes decide the real type: SVG and the rest are refused there with 415.
 */
const UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif', 'image/avif', 'application/octet-stream']

/**
 * The upload's query: none (an image), or `?variant=800&of={id}` (its 800 px copy, docs/12 §3.2). Anything else is a
 * bad request: an unknown key, a second value, another width, or one of the two alone.
 */
const VariantQuery = Schema.Struct({ variant: Schema.Literal(VARIANT), of: Id })
const readUploadQuery = (url: URL): Effect.Effect<string | null, ValidationError> => {
  const entries = [...url.searchParams]
  if (entries.length === 0) return Effect.succeed(null)
  const query = Object.fromEntries(entries)
  return Object.keys(query).length !== entries.length
    ? Effect.fail(new ValidationError({ message: 'invalid upload query' }))
    : Schema.decodeUnknownEffect(VariantQuery)(query, { onExcessProperty: 'error' }).pipe(
        Effect.map((q) => q.of),
        Effect.mapError(() => new ValidationError({ message: 'invalid upload query' })),
      )
}

const sealed = (data: unknown) =>
  Response.json({ ok: true, data }, { status: 200, headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } })

/**
 * `POST /api/cms/<operation>`: the admin CMS API (docs/12 §3.2). Order: known operation (else 404) -> CSRF (POST,
 * trusted Origin, same-origin fetch, JSON) -> session (401; a suspended account counts as none) -> `canManageContent`
 * (403 `PermissionDenied`) -> `cmsWrite` rate limit for writes -> body schema (400) -> program. Never cached.
 */
export const cmsProgram = (request: Request) =>
  Effect.gen(function* () {
    const url = new URL(request.url)
    const { pathname } = url
    const name = pathname.startsWith(PREFIX) ? pathname.slice(PREFIX.length) : ''
    const upload = name === UPLOAD
    const operation = Object.hasOwn(table, name) ? table[name] : undefined
    if (operation === undefined && !upload) return yield* new ResourceUnavailable()
    const { trustedOrigins } = yield* AppConfig
    yield* checkMutationRequest(request, trustedOrigins, upload ? UPLOAD_TYPES : undefined)
    const { caller, session } = yield* readCaller(request)
    const decision = decideContent(session)
    if (!decision.allowed) return yield* new PermissionDenied({ reason: decision.reason })
    if (operation === undefined) {
      // `POST /api/cms/assets`: the image bytes as the body (docs/12 §3.2 "İkili uçlar"), its own rate limit. With
      // `?variant=800&of={id}` the bytes are that image's 800 px copy.
      const of = yield* readUploadQuery(url)
      const limiter = yield* RateLimit
      yield* limiter.hit({ action: 'cmsAsset', ip: caller.ip })
      yield* limiter.hit({ action: 'cmsAsset', target: caller.userId })
      const bytes = yield* readBinaryBody(request, ASSET_LIMITS.bytes)
      return sealed(of === null ? yield* uploadAsset({ bytes }, caller) : yield* uploadVariant({ bytes, of }))
    }
    if (operation.write) {
      const limiter = yield* RateLimit
      yield* limiter.hit({ action: 'cmsWrite', ip: caller.ip })
      yield* limiter.hit({ action: 'cmsWrite', target: caller.userId })
    }
    const body = yield* readBody(request, operation.maxBytes)
    return sealed(yield* operation.run(body, caller))
  })

export const cmsResponse = (request: Request, layer: Layer.Layer<CmsServices, AppError>, meta: RequestMeta) =>
  handle(cmsProgram(request), layer, meta)
