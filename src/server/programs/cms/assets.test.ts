import { assert, describe, it } from '@effect/vitest'
import { eq } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { ASSET_LIMITS } from '../../cms/imageInfo'
import * as schema from '../../db/schema'
import * as AppConfig from '../../services/AppConfig'
import { memoryWith } from '../../services/Cache'
import { Db } from '../../services/Db'
import * as DbMemory from '../../services/Db.memory'
import * as Storage from '../../services/Storage'
import { seedAuthor, seedPost } from '../../testing/blog'
import { jpegBytes, jpegWithExifBytes, pngBytes, svgBytes, webpBytes } from '../../testing/cmsImages'
import { beforeGuardedBatch } from '../../testing/races'
import { rows, T0 } from '../../testing/fixtures'
import { assetUsage, deleteAsset, listAssets, updateAssetAlt, uploadAsset, uploadVariant } from './assets'

const actor = { userId: 'ada' }
const layer = Layer.mergeAll(DbMemory.memory, memoryWith({}), Storage.memory).pipe(Layer.provideMerge(AppConfig.memory()))

const run = <A, E, R extends Db | Storage.Storage | Storage.MemoryStorageControl | AppConfig.AppConfig>(body: Effect.Effect<A, E, R>) =>
  TestClock.setTime(T0 * 1000).pipe(Effect.andThen(seedAuthor('ada')), Effect.andThen(body), Effect.provide(layer))

const tagOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.flip, Effect.map((e) => e._tag))
const keys = Storage.MemoryStorageControl.use((c) => c.keys)
type Database = Parameters<Parameters<Db['Service']['use']>[0]>[0]
const exec = (statement: (d: Database) => Promise<unknown>) => Db.use((db) => db.use(statement))

/** Runs `body` while another request's `write` lands just before its guarded batch (after its reads). */
const withWriteBefore = <A, E, R>(write: (d: Database) => Promise<unknown>, body: Effect.Effect<A, E, R>) =>
  Effect.flatMap(beforeGuardedBatch(exec(write)), (db) => body.pipe(Effect.provideService(Db, db)))

describe('uploadAsset', () => {
  it.effect('stores PNG, JPEG and WebP under blog/a/ with their content type and returns the legacy URL', () =>
    run(Effect.gen(function* () {
      const png = yield* uploadAsset({ bytes: pngBytes(1600, 900) }, actor)
      const jpg = yield* uploadAsset({ bytes: jpegBytes(800, 600) }, actor)
      const webp = yield* uploadAsset({ bytes: webpBytes(1200, 630) }, actor)
      assert.isFalse(png.duplicate)
      const [pngRow] = (yield* rows('cmsAssets')).filter((r) => r.id === png.asset.id)
      assert.match(pngRow?.r2Key ?? '', /^blog\/a\/[0-9A-HJKMNP-TV-Z]{26}\.png$/)
      assert.strictEqual(png.asset.url, `/api/blog/image/${encodeURIComponent(pngRow?.r2Key ?? '')}`)
      assert.deepStrictEqual([png.asset.width, png.asset.height, png.asset.mime], [1600, 900, 'image/png'])
      assert.strictEqual(jpg.asset.mime, 'image/jpeg')
      assert.match(jpg.asset.url, /\.jpg$/)
      assert.strictEqual(webp.asset.mime, 'image/webp')
      const storage = yield* Storage.Storage
      const head = yield* storage.head(pngRow?.r2Key ?? '')
      assert.strictEqual(head._tag === 'Some' ? head.value.contentType : null, 'image/png')
      assert.strictEqual((yield* keys).length, 3)
      assert.strictEqual(pngRow?.createdByUserId, 'ada')
    })))

  it.effect('stores the image without its metadata: no GPS or comment in R2, the orientation kept, the displayed size', () =>
    run(Effect.gen(function* () {
      const photo = jpegWithExifBytes(4000, 3000, 6)
      const { asset } = yield* uploadAsset({ bytes: photo }, actor)
      // Orientation 6 shows the 4000 × 3000 frame turned: 3000 wide, 4000 high.
      assert.deepStrictEqual([asset.width, asset.height], [3000, 4000])
      const storage = yield* Storage.Storage
      const [row] = yield* rows('cmsAssets')
      const stored = yield* storage.get(row?.r2Key ?? '')
      assert.strictEqual(stored._tag, 'Some')
      const bytes = stored._tag === 'Some' ? new Uint8Array(yield* Effect.promise(() => new Response(stored.value.body).arrayBuffer())) : new Uint8Array()
      const text = String.fromCharCode(...bytes)
      assert.notInclude(text, 'GPS')
      assert.notInclude(text, 'my comment')
      assert.include(text, 'Exif')
      assert.strictEqual(row?.bytes, bytes.length)
      assert.isBelow(bytes.length, photo.length)
      // The same photo again is a duplicate (the hash is of the stored bytes); a broken file is refused.
      assert.isTrue((yield* uploadAsset({ bytes: photo }, actor)).duplicate)
      // After the frame header (which readImageInfo accepts), a segment runs past the end.
      const broken = new Uint8Array([...photo.slice(0, -2), 0xff, 0xe1, 0x7f, 0xff, 0])
      assert.deepInclude(yield* uploadAsset({ bytes: broken }, actor).pipe(Effect.flip), { _tag: 'InvalidAsset', reason: 'structure' })
    })))

  it.effect('dedupes by SHA-256: the same bytes return the first image and store nothing new', () =>
    run(Effect.gen(function* () {
      const first = yield* uploadAsset({ bytes: pngBytes(100, 100, 1) }, actor)
      const again = yield* uploadAsset({ bytes: pngBytes(100, 100, 1) }, actor)
      const other = yield* uploadAsset({ bytes: pngBytes(100, 100, 2) }, actor)
      assert.isTrue(again.duplicate)
      assert.strictEqual(again.asset.id, first.asset.id)
      assert.notStrictEqual(other.asset.id, first.asset.id)
      assert.strictEqual((yield* rows('cmsAssets')).length, 2)
      assert.strictEqual((yield* keys).length, 2)
      // A duplicate of an image in use says so.
      yield* seedPost({ id: 'p1', slug: 'one' })
      yield* exec((d) => d.update(schema.posts).set({ coverAssetId: first.asset.id }).where(eq(schema.posts.id, 'p1')))
      assert.isTrue((yield* uploadAsset({ bytes: pngBytes(100, 100, 1) }, actor)).asset.inUse)
      assert.isFalse((yield* uploadAsset({ bytes: pngBytes(100, 100, 2) }, actor)).asset.inUse)
    })))

  it.effect('a failed row insert removes the object it just stored; an insert that may have committed keeps it', () =>
    run(Effect.gen(function* () {
      // No such user: the createdByUserId foreign key fails the insert after the R2 put.
      const error = yield* uploadAsset({ bytes: pngBytes(10, 10) }, { userId: 'ghost' }).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'DbError')
      assert.deepStrictEqual(yield* keys, [])
      assert.strictEqual((yield* rows('cmsAssets')).length, 0)
      // The batch commits but its reply is lost (a D1 network error): the row exists, so the object must stay.
      const lost = yield* Db.use((inner) => {
        let calls = 0
        return uploadAsset({ bytes: pngBytes(10, 10, 3) }, actor).pipe(
          Effect.provideService(Db, Db.of({ use: (query) => (++calls === 2 ? inner.use(query).pipe(Effect.andThen(inner.use(() => Promise.reject(new Error('network'))))) : inner.use(query)) })),
          Effect.flip,
        )
      })
      assert.strictEqual(lost._tag, 'DbError')
      assert.strictEqual((yield* rows('cmsAssets')).length, 1)
      assert.strictEqual((yield* keys).length, 1)
    })))

  it.effect('refuses SVG and other types (415), oversized or unreadable images (422), empty and over-cap bodies', () =>
    run(Effect.gen(function* () {
      assert.strictEqual(yield* tagOf(uploadAsset({ bytes: svgBytes }, actor)), 'UnsupportedFileType')
      assert.strictEqual(yield* tagOf(uploadAsset({ bytes: new TextEncoder().encode('<html>') }, actor)), 'UnsupportedFileType')
      assert.strictEqual(yield* tagOf(uploadAsset({ bytes: pngBytes(5000, 10) }, actor)), 'InvalidAsset')
      assert.strictEqual(yield* tagOf(uploadAsset({ bytes: pngBytes(4096, 4096) }, actor)), 'InvalidAsset')
      assert.strictEqual(yield* tagOf(uploadAsset({ bytes: new Uint8Array(0) }, actor)), 'InvalidAsset')
      const big = new Uint8Array(ASSET_LIMITS.bytes + 1)
      big.set(pngBytes(10, 10))
      assert.strictEqual(yield* tagOf(uploadAsset({ bytes: big }, actor)), 'PayloadTooLarge')
      assert.strictEqual(yield* tagOf(uploadAsset({ bytes: pngBytes(10, 10), alt: 'x'.repeat(201) }, actor)), 'TextTooLong')
      assert.strictEqual((yield* rows('cmsAssets')).length, 0)
      assert.strictEqual((yield* keys).length, 0)
    })))
})

describe('asset usage and delete', () => {
  /** Uploads an image and returns its id, key and URL. */
  const uploaded = (salt: number) =>
    uploadAsset({ bytes: pngBytes(200, 100, salt) }, actor).pipe(
      Effect.map(({ asset }) => ({ id: asset.id, url: asset.url, key: decodeURIComponent(asset.url.slice('/api/blog/image/'.length)) })),
    )

  it.effect('an unused image is deleted with its R2 object; a missing id is AssetUnavailable', () =>
    run(Effect.gen(function* () {
      const a = yield* uploaded(1)
      assert.deepStrictEqual(yield* assetUsage({ assetId: a.id }), { places: [], posts: [] })
      yield* deleteAsset({ assetId: a.id })
      assert.strictEqual((yield* rows('cmsAssets')).length, 0)
      assert.deepStrictEqual(yield* keys, [])
      assert.strictEqual(yield* tagOf(deleteAsset({ assetId: a.id })), 'AssetUnavailable')
    })))

  it.effect('every place counts: drafts, live translations, legal texts, page SEO, settings, avatars, legacy content and cover', () =>
    run(Effect.gen(function* () {
      yield* seedPost({ id: 'p1', slug: 'one' })
      const cases: ReadonlyArray<readonly [string, (img: { id: string; url: string; key: string }) => Effect.Effect<unknown, unknown, Db>]> = [
        ['draft', (img) => exec((d) => d.insert(schema.postDrafts).values({ postId: 'p1', locale: 'tr', slug: 'bir', title: 'T', excerpt: '', contentMd: `![x](${img.url})`, revision: 1, updatedAt: new Date(T0 * 1000) }))],
        ['draft', (img) => exec((d) => d.insert(schema.postDrafts).values({ postId: 'p1', locale: 'de', slug: 'ein', title: 'T', excerpt: '', contentMd: 'no image', ogAssetId: img.id, revision: 1, updatedAt: new Date(T0 * 1000) }))],
        ['translation', (img) => exec((d) => d.update(schema.postTranslations).set({ contentMd: `raw key ${img.key}` }).where(eq(schema.postTranslations.postId, 'p1')))],
        ['translation', (img) => exec((d) => d.update(schema.postTranslations).set({ ogAssetId: img.id }).where(eq(schema.postTranslations.postId, 'p1')))],
        ['post', (img) => exec((d) => d.update(schema.posts).set({ content: `![legacy](https://viz-cad.com${img.url})` }).where(eq(schema.posts.id, 'p1')))],
        ['post', (img) => exec((d) => d.update(schema.posts).set({ coverImage: img.url }).where(eq(schema.posts.id, 'p1')))],
        ['post', (img) => exec((d) => d.update(schema.posts).set({ coverAssetId: img.id }).where(eq(schema.posts.id, 'p1')))],
        ['legal', (img) => exec((d) => d.insert(schema.legalDocuments).values({ id: `l-${img.id}`, kind: 'terms', locale: 'en', version: 1, title: 'Terms', contentMd: `![](${img.url})`, contentHtml: '', effectiveAt: new Date(T0 * 1000), createdAt: new Date(T0 * 1000) }))],
        ['pageSeo', (img) => exec((d) => d.insert(schema.pageSeo).values({ pageKey: 'landing', locale: 'en', draftOgAssetId: img.id, updatedAt: new Date(T0 * 1000) }))],
        ['setting', (img) => exec((d) => d.insert(schema.siteSettings).values({ key: 'organization.logoAssetId', value: img.id, updatedAt: new Date(T0 * 1000) }))],
        ['author', (img) => exec((d) => d.update(schema.authorProfiles).set({ avatarAssetId: img.id }).where(eq(schema.authorProfiles.userId, 'ada')))],
        ['author', (img) => exec((d) => d.update(schema.authorProfiles).set({ avatarAssetId: null, avatarUrl: img.url }).where(eq(schema.authorProfiles.userId, 'ada')))],
      ]
      let salt = 10
      for (const [place, use] of cases) {
        const img = yield* uploaded(salt++)
        yield* use(img)
        const usage = yield* assetUsage({ assetId: img.id })
        assert.include(usage.places, place, place)
        const error = yield* deleteAsset({ assetId: img.id }).pipe(Effect.flip)
        assert.strictEqual(error._tag, 'AssetInUse', place)
        if (error._tag === 'AssetInUse') assert.include(error.places, place)
        const listed = (yield* listAssets({})).rows.find((r) => r.id === img.id)
        assert.isTrue(listed?.inUse, place)
        // Reset the place so the next case starts clean.
        yield* exec((d) =>
          d.batch([
            d.delete(schema.postDrafts),
            d.update(schema.postTranslations).set({ contentMd: '# x', ogAssetId: null }),
            d.update(schema.posts).set({ content: '# x', coverImage: null, coverAssetId: null }),
            d.delete(schema.legalDocuments),
            d.delete(schema.pageSeo),
            d.delete(schema.siteSettings),
            d.update(schema.authorProfiles).set({ avatarAssetId: null, avatarUrl: null }),
          ]),
        )
        assert.isFalse((yield* listAssets({})).rows.find((r) => r.id === img.id)?.inUse, `${place} reset`)
      }
      // The post that uses an image is named in the usage.
      const img = yield* uploaded(99)
      yield* exec((d) => d.update(schema.posts).set({ coverAssetId: img.id }).where(eq(schema.posts.id, 'p1')))
      assert.deepStrictEqual((yield* assetUsage({ assetId: img.id })).posts.map((p) => p.id), ['p1'])
    })))

  it.effect('usage search ignores case and the spelling of the path (%2f, mixed encodings)', () =>
    run(Effect.gen(function* () {
      yield* seedPost({ id: 'p1', slug: 'one' })
      const spellings: ReadonlyArray<(img: { url: string; key: string }) => string> = [
        (img) => img.url.toLowerCase(),
        (img) => `/api/blog/image/${img.key.replace('blog/a/', 'blog/a%2F')}`,
        (img) => `https://viz-cad.com/api/blog/image/${encodeURIComponent(img.key).replace(/%2F/g, '%2f')}`,
        (img) => img.key.toUpperCase(),
      ]
      let salt = 30
      for (const spell of spellings) {
        const img = yield* uploaded(salt++)
        const text = spell(img)
        yield* exec((d) => d.update(schema.postTranslations).set({ contentMd: `![x](${text})` }).where(eq(schema.postTranslations.postId, 'p1')))
        assert.include((yield* assetUsage({ assetId: img.id })).places, 'translation', text)
        assert.isTrue((yield* listAssets({})).rows.find((r) => r.id === img.id)?.inUse, text)
        assert.strictEqual(yield* tagOf(deleteAsset({ assetId: img.id })), 'AssetInUse', text)
      }
      // A legacy key outside blog/a/ is matched raw or encoded, in any case.
      const legacy = yield* uploaded(40)
      yield* exec((d) => d.update(schema.cmsAssets).set({ r2Key: 'blog/Old_Cover.png' }).where(eq(schema.cmsAssets.id, legacy.id)))
      yield* exec((d) => d.update(schema.posts).set({ content: '![x](/api/blog/image/blog%2fold_cover.png)' }).where(eq(schema.posts.id, 'p1')))
      assert.include((yield* assetUsage({ assetId: legacy.id })).places, 'post')
      assert.isTrue((yield* listAssets({})).rows.find((r) => r.id === legacy.id)?.inUse)
    })))

  it.effect('a save that lands between the usage check and the delete stops the delete (batch guard)', () =>
    run(Effect.gen(function* () {
      yield* seedPost({ id: 'p1', slug: 'one' })
      const inDraft = yield* uploaded(1)
      const draftError = yield* withWriteBefore(
        (d) => d.insert(schema.postDrafts).values({ postId: 'p1', locale: 'tr', slug: 'bir', title: 'T', excerpt: '', contentMd: `![x](${inDraft.url})`, revision: 1, updatedAt: new Date(T0 * 1000) }),
        deleteAsset({ assetId: inDraft.id }),
      ).pipe(Effect.flip)
      assert.deepStrictEqual(draftError._tag === 'AssetInUse' ? draftError.places : draftError._tag, ['draft'])
      const asCover = yield* uploaded(2)
      const coverError = yield* withWriteBefore((d) => d.update(schema.posts).set({ coverAssetId: asCover.id }).where(eq(schema.posts.id, 'p1')), deleteAsset({ assetId: asCover.id })).pipe(Effect.flip)
      assert.strictEqual(coverError._tag, 'AssetInUse')
      // Both images and their objects are still there, and the cover was not emptied by ON DELETE SET NULL.
      assert.strictEqual((yield* rows('cmsAssets')).length, 2)
      assert.strictEqual((yield* keys).length, 2)
      assert.strictEqual((yield* rows('posts')).find((r) => r.id === 'p1')?.coverAssetId, asCover.id)
    })))

  it.effect('a variant key in use blocks the delete too, and every variant object is removed with an unused image', () =>
    run(Effect.gen(function* () {
      const img = yield* uploaded(1)
      const storage = yield* Storage.Storage
      const variant = img.key.replace('.png', '-800.webp')
      yield* storage.put(variant, 'v', { contentType: 'image/webp' })
      yield* exec((d) => d.update(schema.cmsAssets).set({ variants: { '800': variant } }).where(eq(schema.cmsAssets.id, img.id)))
      yield* seedPost({ id: 'p1', slug: 'one' })
      yield* exec((d) => d.update(schema.posts).set({ content: `![v](/api/blog/image/${encodeURIComponent(variant)})` }).where(eq(schema.posts.id, 'p1')))
      assert.strictEqual(yield* tagOf(deleteAsset({ assetId: img.id })), 'AssetInUse')
      yield* exec((d) => d.update(schema.posts).set({ content: '# x' }).where(eq(schema.posts.id, 'p1')))
      yield* deleteAsset({ assetId: img.id })
      assert.deepStrictEqual(yield* keys, [])
    })))

  it.effect('alt text is trimmed, capped and cleared with an empty value; listing pages newest first', () =>
    run(Effect.gen(function* () {
      const a = yield* uploaded(1)
      assert.deepStrictEqual(yield* updateAssetAlt({ assetId: a.id, alt: '  A gear  ' }), { alt: 'A gear' })
      assert.strictEqual(yield* tagOf(updateAssetAlt({ assetId: a.id, alt: 'x'.repeat(201) })), 'TextTooLong')
      assert.strictEqual(yield* tagOf(updateAssetAlt({ assetId: 'nope', alt: 'x' })), 'AssetUnavailable')
      assert.strictEqual((yield* listAssets({})).rows[0]?.alt, 'A gear')
      yield* updateAssetAlt({ assetId: a.id, alt: '  ' })
      assert.strictEqual((yield* listAssets({})).rows[0]?.alt, null)
      yield* TestClock.adjust('1 second')
      const b = yield* uploaded(2)
      const list = yield* listAssets({})
      assert.deepStrictEqual(list.rows.map((r) => r.id), [b.id, a.id])
      assert.strictEqual(list.next, null)
      assert.deepStrictEqual((yield* listAssets({ cursor: b.id })).rows.map((r) => r.id), [a.id])
    })))
})

describe('uploadVariant (800 px copy)', () => {
  const parent = (width = 1600, height = 900) => uploadAsset({ bytes: pngBytes(width, height, width + height) }, actor).pipe(Effect.map((r) => r.asset))
  const keyOf = (id: string) => rows('cmsAssets').pipe(Effect.map((all) => all.find((r) => r.id === id)))

  it.effect('stores the copy at blog/a/{id}-800.{ext} with its type, names it in variants and returns its URL; a second copy is a duplicate', () =>
    run(Effect.gen(function* () {
      const image = yield* parent()
      const result = yield* uploadVariant({ bytes: webpBytes(800, 450), of: image.id })
      assert.isFalse(result.duplicate)
      const row = yield* keyOf(image.id)
      const variantKey = `blog/a/${image.id}-800.webp`
      assert.deepStrictEqual(row?.variants, { '800': variantKey })
      assert.strictEqual(result.asset.variant, `/api/blog/image/${encodeURIComponent(variantKey)}`)
      assert.strictEqual(result.asset.id, image.id)
      const storage = yield* Storage.Storage
      const head = yield* storage.head(variantKey)
      assert.strictEqual(head._tag === 'Some' ? head.value.contentType : null, 'image/webp')
      const before = (yield* keys).length
      // A JPEG copy of the same image now (Safari): the first copy stays, nothing new is stored.
      const again = yield* uploadVariant({ bytes: jpegBytes(800, 450), of: image.id })
      assert.isTrue(again.duplicate)
      assert.strictEqual((yield* keys).length, before)
      assert.strictEqual((yield* listAssets({})).rows[0]?.variant, result.asset.variant)
    })))

  it.effect('a JPEG copy (no WebP encoder) is stored as -800.jpg; ±1 px of height is rounding', () =>
    run(Effect.gen(function* () {
      const image = yield* parent(1500, 1001)
      // 1001 × 800 / 1500 = 533.9: 533 and 534 both fit.
      yield* uploadVariant({ bytes: jpegBytes(800, 533), of: image.id })
      assert.deepStrictEqual((yield* keyOf(image.id))?.variants, { '800': `blog/a/${image.id}-800.jpg` })
    })))

  it.effect('refuses a copy that does not fit its image, an image of 800 px or less, an unknown image, and SVG', () =>
    run(Effect.gen(function* () {
      const image = yield* parent()
      const small = yield* parent(800, 600)
      const reason = <A, R>(effect: Effect.Effect<A, { readonly _tag: string }, R>) =>
        effect.pipe(Effect.flip, Effect.map((e) => ('reason' in e ? `${e._tag}:${String(e.reason)}` : e._tag)))
      assert.strictEqual(yield* reason(uploadVariant({ bytes: webpBytes(640, 360), of: image.id })), 'InvalidAsset:variant')
      assert.strictEqual(yield* reason(uploadVariant({ bytes: webpBytes(800, 600), of: image.id })), 'InvalidAsset:variant')
      assert.strictEqual(yield* reason(uploadVariant({ bytes: webpBytes(1600, 900), of: image.id })), 'InvalidAsset:variant')
      assert.strictEqual(yield* reason(uploadVariant({ bytes: webpBytes(800, 600), of: small.id })), 'InvalidAsset:variant')
      assert.strictEqual(yield* reason(uploadVariant({ bytes: webpBytes(800, 450), of: 'nope' })), 'AssetUnavailable')
      assert.strictEqual(yield* reason(uploadVariant({ bytes: svgBytes, of: image.id })), 'UnsupportedFileType')
      assert.strictEqual(yield* reason(uploadVariant({ bytes: new Uint8Array(), of: image.id })), 'InvalidAsset:empty')
      assert.isTrue((yield* rows('cmsAssets')).every((r) => r.variants === null))
      assert.strictEqual((yield* keys).length, 2)
    })))

  it.effect('compares displayed sizes: a turned photo (EXIF 6) takes a turned copy; its metadata is removed', () =>
    run(Effect.gen(function* () {
      const { asset } = yield* uploadAsset({ bytes: jpegWithExifBytes(4000, 3000, 6) }, actor)
      assert.deepStrictEqual([asset.width, asset.height], [3000, 4000])
      // Shown 800 × 1067: stored 1067 × 800 with orientation 6.
      const copy = jpegWithExifBytes(1067, 800, 6)
      yield* uploadVariant({ bytes: copy, of: asset.id })
      const storage = yield* Storage.Storage
      const stored = yield* storage.get(`blog/a/${asset.id}-800.jpg`)
      const bytes = stored._tag === 'Some' ? new Uint8Array(yield* Effect.promise(() => new Response(stored.value.body).arrayBuffer())) : new Uint8Array()
      assert.isAbove(bytes.length, 0)
      assert.notInclude(String.fromCharCode(...bytes), 'GPS')
    })))

  it.effect('the image deleted before the write: AssetUnavailable and the copy object is removed', () =>
    run(Effect.gen(function* () {
      const image = yield* parent()
      const error = yield* withWriteBefore((d) => d.delete(schema.cmsAssets).where(eq(schema.cmsAssets.id, image.id)), uploadVariant({ bytes: webpBytes(800, 450), of: image.id })).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'AssetUnavailable')
      assert.notInclude(yield* keys, `blog/a/${image.id}-800.webp`)
    })))

  it.effect('another copy written first wins: ours is removed (a different key) and the winner returned as a duplicate', () =>
    run(Effect.gen(function* () {
      const image = yield* parent()
      const storage = yield* Storage.Storage
      const winner = `blog/a/${image.id}-800.jpg`
      yield* storage.put(winner, 'w', { contentType: 'image/jpeg' })
      const result = yield* withWriteBefore(
        (d) => d.update(schema.cmsAssets).set({ variants: { '800': winner } }).where(eq(schema.cmsAssets.id, image.id)),
        uploadVariant({ bytes: webpBytes(800, 450), of: image.id }),
      )
      assert.isTrue(result.duplicate)
      assert.strictEqual(result.asset.variant, `/api/blog/image/${encodeURIComponent(winner)}`)
      assert.include(yield* keys, winner)
      assert.notInclude(yield* keys, `blog/a/${image.id}-800.webp`)
    })))

  it.effect('deleting the image removes its copy, also one stored after the delete read the row', () =>
    run(Effect.gen(function* () {
      const image = yield* parent()
      // The copy's object exists but the row does not name it (its write landed after deleteAsset read the row).
      const storage = yield* Storage.Storage
      yield* storage.put(`blog/a/${image.id}-800.webp`, 'v', { contentType: 'image/webp' })
      yield* deleteAsset({ assetId: image.id })
      assert.deepStrictEqual(yield* keys, [])
    })))
})
