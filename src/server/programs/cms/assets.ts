/**
 * CMS images behind `/api/cms` (docs/12 §3.2 "Görseller", §7.3): upload, list, alt text, usage and delete. Callers are
 * platform admins (http/cms.ts and http/cmsAssets.ts check `canManageContent` first).
 *
 * - **Upload.** The magic bytes decide the type: PNG, JPEG or WebP only (SVG and the rest `UnsupportedFileType`); the
 *   size comes from the header and is capped (`ASSET_LIMITS`). Metadata (EXIF with GPS, XMP, IPTC, comments) is
 *   removed byte by byte before anything is stored (cms/imageMetadata.ts); the EXIF orientation stays, and the stored
 *   width and height are the displayed ones. The same stored bytes (SHA-256) are kept once: a second upload returns
 *   the first image. R2 gets the right `contentType`, so `/api/blog/image` (and the legacy Worker, which
 *   reads the same metadata) serves it with its own type.
 * - **URLs** keep the legacy shape `/api/blog/image/{encodeURIComponent(r2Key)}` with keys under `blog/a/`, the prefix
 *   the deletion worker never touches: a rollback to the old Worker keeps every new image working.
 * - **Delete** is refused while the image is used anywhere (`AssetInUse`): drafts, live translations, legal texts, page
 *   SEO, settings, author avatars, and the legacy `posts.content` / `posts.coverImage` text. Text columns are searched
 *   for both the raw and the URL-encoded key, variants included, ignoring case. The same conditions guard the delete
 *   batch, so a save that lands between the check and the delete stops it.
 */
import { desc, eq, lt, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { type AdminAsset, type AdminAssetList, ASSET_UPLOAD, type AssetUsage, type UploadResult } from '#/shared/cmsTypes'
import { ASSET_EXTENSION, ASSET_LIMITS, readImageInfo } from '../../cms/imageInfo'
import { displaySize, stripMetadata } from '../../cms/imageMetadata'
import { blogImageUrl } from '../../cms/markdown'
import * as schema from '../../db/schema'
import { AssetInUse, AssetUnavailable, ContentConflict, InvalidAsset, PayloadTooLarge, TextTooLong, UnsupportedFileType, WriteConflict } from '../../errors'
import { type Database, Db } from '../../services/Db'
import { Storage } from '../../services/Storage'
import { fromUnixSeconds, toUnixSeconds } from '../../time'
import { guard, runBatch } from '../batch'
import { newUlid, nowSeconds } from '../ids'
import type { Actor } from './posts'

const ca = schema.cmsAssets
type AssetRow = typeof schema.cmsAssets.$inferSelect

const ASSET_ALT_MAX = 200
const ASSET_PAGE_SIZE = 60
/** The one variant there is: an 800 px wide copy (`variants` key, `?variant=800`). */
export const VARIANT = String(ASSET_UPLOAD.variantWidth)
const VARIANT_WIDTH = ASSET_UPLOAD.variantWidth

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = (bytes: Uint8Array) => Effect.promise(() => crypto.subtle.digest('SHA-256', bytes.slice())).pipe(Effect.map(hex))

const toAdmin = (row: AssetRow, inUse: boolean): AdminAsset => ({
  id: row.id,
  url: blogImageUrl(row.r2Key),
  mime: row.mime,
  bytes: row.bytes,
  width: row.width,
  height: row.height,
  alt: row.alt,
  createdAt: toUnixSeconds(row.createdAt),
  inUse,
  variant: variantUrl(row),
})

const variantUrl = (row: AssetRow) => {
  const key = row.variants?.[VARIANT]
  return key === undefined ? null : blogImageUrl(key)
}

// ---------------------------------------------------------------------------------------------------------------------
// Usage

/**
 * `instr(lower(column), lower(needle)) > 0` for any needle (no LIKE: legacy keys may hold `_` or `%`). Case is ignored:
 * a hand-written URL may encode `/` as `%2f`, and a false match only keeps an image. NULL columns never match.
 */
const contains = (column: string, needles: ReadonlyArray<SQL>) => sql.join(needles.map((n) => sql`instr(lower(${sql.raw(column)}), lower(${n})) > 0`), sql` OR `)

/**
 * One SQL condition per place for an asset given as SQL (`id`, and the text needles: raw and encoded keys). Used both
 * per row of the list (correlated to the asset row) and for one asset before delete.
 */
const usageConditions = (id: SQL, needles: ReadonlyArray<SQL>): ReadonlyArray<readonly [string, SQL]> => [
  ['post', sql`EXISTS (SELECT 1 FROM "posts" x WHERE x."coverAssetId" = ${id} OR ${contains('x."content"', needles)} OR ${contains('x."coverImage"', needles)})`],
  ['translation', sql`EXISTS (SELECT 1 FROM "post_translations" x WHERE x."ogAssetId" = ${id} OR ${contains('x."contentMd"', needles)})`],
  ['draft', sql`EXISTS (SELECT 1 FROM "post_drafts" x WHERE x."ogAssetId" = ${id} OR ${contains('x."contentMd"', needles)})`],
  ['legal', sql`EXISTS (SELECT 1 FROM "legal_documents" x WHERE ${contains('x."contentMd"', needles)})`],
  ['pageSeo', sql`EXISTS (SELECT 1 FROM "page_seo" x WHERE x."ogAssetId" = ${id} OR x."draftOgAssetId" = ${id})`],
  ['author', sql`EXISTS (SELECT 1 FROM "author_profiles" x WHERE x."avatarAssetId" = ${id} OR ${contains('x."avatarUrl"', needles)})`],
  // Settings hold asset ids (`organization.logoAssetId`, `defaultOg.*`) or URLs inside a JSON value.
  ['setting', sql`EXISTS (SELECT 1 FROM "site_settings" x WHERE instr(x."value", ${id}) > 0 OR ${contains('x."value"', needles)})`],
]

/** Keys we upload (`blog/a/{ulid}.{ext}`, variants `blog/a/{ulid}-{w}.{ext}`) are unique by their file name. */
const OWN_PREFIX = 'blog/a/'

/**
 * Every key of the asset (the original and its variants), raw and as the legacy URL encodes it. For our own keys the
 * file name alone is searched: it is unique and has nothing to encode, so any spelling of the path matches.
 */
const needlesOf = (row: AssetRow) => {
  const keys = [row.r2Key, ...Object.values(row.variants ?? {})]
  return [...new Set(keys.flatMap((key) => (key.startsWith(OWN_PREFIX) ? [key.slice(OWN_PREFIX.length)] : [key, encodeURIComponent(key)])))].map((value) => sql`${value}`)
}

/** Correlated to the list's asset row (the original key only); the same needles as `needlesOf`. */
const listNeedles = [
  sql`CASE WHEN substr(${ca.r2Key}, 1, ${OWN_PREFIX.length}) = ${OWN_PREFIX} THEN substr(${ca.r2Key}, ${OWN_PREFIX.length + 1}) ELSE ${ca.r2Key} END`,
  sql`replace(${ca.r2Key}, '/', '%2F')`,
]
/** Whether any place uses the asset, as one SQL condition. */
const anyUsage = (conditions: ReadonlyArray<readonly [string, SQL]>) => sql`(${sql.join(conditions.map(([, condition]) => sql`(${condition})`), sql` OR `)})`
const inUseSql = sql<number>`${anyUsage(usageConditions(sql`${ca.id}`, listNeedles))}`

const requireRow = Effect.fnUntraced(function* (assetId: string) {
  const db = yield* Db
  const rows = yield* db.use((d) => d.select().from(ca).where(eq(ca.id, assetId)).limit(1))
  const row = rows[0]
  if (row === undefined) return yield* new AssetUnavailable()
  return row
})

const usageOf = Effect.fnUntraced(function* (row: AssetRow) {
  const db = yield* Db
  const id = sql`${row.id}`
  const needles = needlesOf(row)
  const conditions = usageConditions(id, needles)
  const p = schema.posts
  const [flags, posts] = yield* db.use((d) =>
    d.batch([
      d.select(Object.fromEntries(conditions.map(([place, condition]) => [place, sql<number>`${condition}`.as(place)]))).from(sql`(SELECT 1)`),
      d
        .select({ id: p.id, title: p.title })
        .from(p)
        .where(
          sql`${p.coverAssetId} = ${id} OR ${contains('"posts"."content"', needles)} OR ${contains('"posts"."coverImage"', needles)}
            OR EXISTS (SELECT 1 FROM "post_translations" x WHERE x."postId" = ${p.id} AND (x."ogAssetId" = ${id} OR ${contains('x."contentMd"', needles)}))
            OR EXISTS (SELECT 1 FROM "post_drafts" x WHERE x."postId" = ${p.id} AND (x."ogAssetId" = ${id} OR ${contains('x."contentMd"', needles)}))`,
        )
        .orderBy(desc(p.updatedAt))
        .limit(20),
    ]),
  )
  const flagRow = (flags[0] ?? {}) as Record<string, number>
  return { places: conditions.map(([place]) => place).filter((place) => Number(flagRow[place] ?? 0) > 0), posts } satisfies AssetUsage
})

/**
 * Batch statements that abort the batch unless the asset (when one is set) still exists at write time: a save holding
 * an id read before a concurrent `deleteAsset` fails cleanly instead of on the foreign key.
 */
export const assetStillExists = (d: Database, assetId: string | null) =>
  assetId === null ? [] : [guard(d, sql`EXISTS (SELECT 1 FROM ${ca} AS x WHERE x."id" = ${assetId})`)]

/** After a batch with `assetStillExists` failed its guard: `AssetUnavailable` when the asset is gone, else `ContentConflict`. */
export const conflictOrAssetGone = (assetId: string | null) =>
  (assetId === null ? Effect.void : requireRow(assetId)).pipe(Effect.andThen(Effect.fail(new ContentConflict())))

/** `assetUsage(assetId)`: where the image is used (the grid's "used in" list). */
export const assetUsage = Effect.fn('assetUsage')(function* (input: { readonly assetId: string }) {
  return yield* usageOf(yield* requireRow(input.assetId))
})

// ---------------------------------------------------------------------------------------------------------------------
// Reads and writes

/** `listAssets`: newest first (ULID ids sort by creation), 60 per page, each with whether it is used. */
export const listAssets = Effect.fn('listAssets')(function* (input: { readonly cursor?: string | undefined }) {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d
      .select({ asset: ca, inUse: inUseSql.as('inUse') })
      .from(ca)
      .where(input.cursor === undefined ? undefined : lt(ca.id, input.cursor))
      .orderBy(desc(ca.id))
      .limit(ASSET_PAGE_SIZE + 1),
  )
  const page = rows.slice(0, ASSET_PAGE_SIZE)
  return {
    rows: page.map((r) => toAdmin(r.asset, Number(r.inUse) > 0)),
    next: rows.length > ASSET_PAGE_SIZE ? (page.at(-1)?.asset.id ?? null) : null,
  } satisfies AdminAssetList
})

/**
 * `uploadAsset(bytes)`: checks the bytes (type by magic bytes, header size, caps), dedupes by SHA-256, puts the object
 * to R2 under `blog/a/{ulid}.{ext}` with its content type, then writes the `cms_assets` row. A concurrent upload of the
 * same bytes that wins the row keeps its object; ours is removed and the winner returned.
 */
export const uploadAsset = Effect.fn('uploadAsset')(function* (input: { readonly bytes: Uint8Array; readonly alt?: string | null }, actor: Actor) {
  if (input.bytes.length === 0) return yield* new InvalidAsset({ reason: 'empty' })
  if (input.bytes.length > ASSET_LIMITS.bytes) return yield* new PayloadTooLarge()
  const alt = input.alt?.trim() || null
  if (alt !== null && alt.length > ASSET_ALT_MAX) return yield* new TextTooLong({ field: 'alt', max: ASSET_ALT_MAX })
  const info = readImageInfo(input.bytes)
  if (!info.ok) return yield* info.reason === 'type' ? new UnsupportedFileType() : new InvalidAsset({ reason: 'dimensions' })
  const stripped = stripMetadata(input.bytes, info.mime)
  if (stripped === null) return yield* new InvalidAsset({ reason: 'structure' })
  const bytes = stripped.bytes
  const size = displaySize(info, stripped.orientation)
  const digest = yield* sha256(bytes)
  const db = yield* Db
  const bySha = (sha: string) =>
    db.use((d) => d.select({ asset: ca, inUse: inUseSql.as('inUse') }).from(ca).where(eq(ca.sha256, sha)).limit(1)).pipe(
      Effect.map((r) => (r[0] === undefined ? undefined : toAdmin(r[0].asset, Number(r[0].inUse) > 0))),
    )
  const existing = yield* bySha(digest)
  if (existing !== undefined) return { asset: existing, duplicate: true } satisfies UploadResult

  const id = yield* newUlid
  const r2Key = `blog/a/${id}.${ASSET_EXTENSION[info.mime]}`
  const storage = yield* Storage
  yield* storage.put(r2Key, bytes, { contentType: info.mime })
  const now = fromUnixSeconds(yield* nowSeconds)
  const row: AssetRow = { id, r2Key, mime: info.mime, bytes: bytes.length, width: size.width, height: size.height, sha256: digest, variants: null, alt, createdAt: now, createdByUserId: actor.userId }
  // The only statement has no guard: a WriteConflict here is the sha256 unique key (another upload won).
  const raced = yield* runBatch((d) => [d.insert(ca).values(row)], [['cms_assets.sha256', () => new WriteConflict()]]).pipe(
    Effect.as(false),
    Effect.catchTag('WriteConflict', () => Effect.succeed(true)),
    // Any other failure leaves the object without a row. A D1 error does not prove the insert did not commit, so the
    // object goes only when the row is surely absent; if that read fails too, an unused object stays (never a broken image).
    Effect.tapError(() =>
      db.use((d) => d.select({ id: ca.id }).from(ca).where(eq(ca.id, id)).limit(1)).pipe(
        Effect.flatMap((found) => (found.length === 0 ? storage.delete([r2Key]) : Effect.void)),
        Effect.ignore,
      ),
    ),
  )
  if (!raced) return { asset: toAdmin(row, false), duplicate: false } satisfies UploadResult
  yield* storage.delete([r2Key]).pipe(Effect.ignore)
  const winner = yield* bySha(digest)
  if (winner === undefined) return yield* new AssetUnavailable()
  return { asset: winner, duplicate: true } satisfies UploadResult
})

/**
 * Every key a variant of this asset can have (`blog/a/{id}-800.{ext}`). Deleting them all, not only the ones the row
 * named when it was read, removes a variant whose upload landed between that read and the delete.
 */
const variantKeysOf = (row: AssetRow) =>
  row.r2Key.startsWith(OWN_PREFIX) ? Object.values(ASSET_EXTENSION).map((ext) => `${OWN_PREFIX}${row.id}-${VARIANT}.${ext}`) : []

/** The asset as the admin list shows it (with `inUse`), or `AssetUnavailable`. */
const readAdmin = Effect.fnUntraced(function* (assetId: string) {
  const db = yield* Db
  const found = yield* db.use((d) => d.select({ asset: ca, inUse: inUseSql.as('inUse') }).from(ca).where(eq(ca.id, assetId)).limit(1))
  const row = found[0]
  if (row === undefined) return yield* new AssetUnavailable()
  return toAdmin(row.asset, Number(row.inUse) > 0)
})

/**
 * `uploadVariant(bytes, of)`: the 800 px copy of an uploaded image (`POST /api/cms/assets?variant=800&of={id}`,
 * docs/12 §7.3), made by the editor in the browser. Checked like an upload (magic bytes, header size, metadata removed),
 * then against its image: the image must be wider than 800 px, the copy exactly 800 px wide with the same aspect ratio
 * (±1 px of height for rounding), else `InvalidAsset` `variant`. Stored at `blog/a/{id}-800.{ext}` and named in
 * `cms_assets.variants`; nothing is decoded on the server. A variant already there is kept and returned (`duplicate`).
 * The row write is guarded (the image still exists and still has no variant): a lost race removes our object unless
 * the winner stored the same key, and a deleted image is `AssetUnavailable`.
 */
export const uploadVariant = Effect.fn('uploadVariant')(function* (input: { readonly bytes: Uint8Array; readonly of: string }) {
  if (input.bytes.length === 0) return yield* new InvalidAsset({ reason: 'empty' })
  if (input.bytes.length > ASSET_LIMITS.bytes) return yield* new PayloadTooLarge()
  const info = readImageInfo(input.bytes)
  if (!info.ok) return yield* info.reason === 'type' ? new UnsupportedFileType() : new InvalidAsset({ reason: 'dimensions' })
  const stripped = stripMetadata(input.bytes, info.mime)
  if (stripped === null) return yield* new InvalidAsset({ reason: 'structure' })
  const size = displaySize(info, stripped.orientation)
  const parent = yield* requireRow(input.of)
  const fits =
    parent.r2Key.startsWith(OWN_PREFIX) &&
    parent.width > VARIANT_WIDTH &&
    size.width === VARIANT_WIDTH &&
    Math.abs(size.height - (parent.height * VARIANT_WIDTH) / parent.width) <= 1
  if (!fits) return yield* new InvalidAsset({ reason: 'variant' })
  if (parent.variants?.[VARIANT] !== undefined) return { asset: yield* readAdmin(parent.id), duplicate: true } satisfies UploadResult

  const key = `${OWN_PREFIX}${parent.id}-${VARIANT}.${ASSET_EXTENSION[info.mime]}`
  const storage = yield* Storage
  yield* storage.put(key, stripped.bytes, { contentType: info.mime })
  const path = `$."${VARIANT}"`
  const db = yield* Db
  /** After a failed write: our object goes unless the row names it (the winner stored the same key). */
  const keepOrRemove = db.use((d) => d.select({ variants: ca.variants }).from(ca).where(eq(ca.id, parent.id)).limit(1)).pipe(
    Effect.flatMap((found) => (found[0]?.variants?.[VARIANT] === key ? Effect.void : storage.delete([key]))),
  )
  const raced = yield* runBatch((d) => [
    guard(d, sql`EXISTS (SELECT 1 FROM ${ca} AS x WHERE x."id" = ${parent.id} AND json_extract(coalesce(x."variants", '{}'), ${path}) IS NULL)`),
    d.update(ca).set({ variants: sql`json_set(coalesce(${ca.variants}, '{}'), ${path}, ${key})` }).where(eq(ca.id, parent.id)),
  ]).pipe(
    Effect.as(false),
    Effect.catchTag('WriteConflict', () => Effect.succeed(true)),
    // As in `uploadAsset`: a D1 error does not prove the write did not commit, so the object goes only when the row
    // surely does not name it; if that read fails too, an unused object stays (never a broken image).
    Effect.tapError(() => keepOrRemove.pipe(Effect.ignore)),
  )
  if (raced) yield* keepOrRemove.pipe(Effect.ignore)
  return { asset: yield* readAdmin(parent.id), duplicate: raced } satisfies UploadResult
})

/** `updateAssetAlt(assetId, alt)`: the default (English) alt text offered when the image is placed. */
export const updateAssetAlt = Effect.fn('updateAssetAlt')(function* (input: { readonly assetId: string; readonly alt: string | null }) {
  const alt = input.alt?.trim() || null
  if (alt !== null && alt.length > ASSET_ALT_MAX) return yield* new TextTooLong({ field: 'alt', max: ASSET_ALT_MAX })
  const row = yield* requireRow(input.assetId)
  yield* runBatch((d) => [d.update(ca).set({ alt }).where(eq(ca.id, row.id))])
  return { alt }
})

/**
 * `deleteAsset(assetId)`: refused while used (`AssetInUse` lists the places). The row goes first, then the R2 objects
 * (original and variants); an R2 failure leaves an unreferenced object under `blog/`, never a broken image. The batch
 * re-checks every usage condition at write time: a save that lands after the check (a new cover, an image in a draft)
 * makes it `AssetInUse` too, instead of a broken image or an emptied FK.
 */
export const deleteAsset = Effect.fn('deleteAsset')(function* (input: { readonly assetId: string }) {
  const row = yield* requireRow(input.assetId)
  const usage = yield* usageOf(row)
  if (usage.places.length > 0) return yield* new AssetInUse({ places: usage.places })
  const unused = sql`NOT ${anyUsage(usageConditions(sql`${row.id}`, needlesOf(row)))}`
  yield* runBatch((d) => [guard(d, unused), d.delete(ca).where(eq(ca.id, row.id))]).pipe(
    Effect.catchTag('WriteConflict', () => usageOf(row).pipe(Effect.flatMap((now) => Effect.fail(new AssetInUse({ places: now.places }))))),
  )
  const storage = yield* Storage
  yield* storage.delete([...new Set([row.r2Key, ...Object.values(row.variants ?? {}), ...variantKeysOf(row)])]).pipe(
    Effect.catchTag('StorageError', () => Effect.logWarning('cms asset object delete failed').pipe(Effect.annotateLogs({ asset: row.id }))),
  )
  return { deleted: true }
})
