import { Effect, type Layer, Option } from 'effect'
import { ResourceUnavailable, type AppError } from '../errors'
import { type ObjectInfo, Storage } from '../services/Storage'
import { decodeComponent } from '../uri'
import { handle, type RequestMeta } from './respond'

/**
 * `GET /api/blog/image/{encodeURIComponent(r2Key)}` (docs/12 rule 5, §1.1): the legacy blog image URL, kept as is so
 * every image link in posts and `posts.coverImage` keeps working (and so do links written by the new admin, §7.3).
 *
 * - Only keys under `blog/` (the prefix the deletion worker never touches). Anything else, a malformed escape or a
 *   `..` segment is 404, the same answer as a missing object, so nothing outside `blog/` can be probed.
 * - The key is read from the raw path and decoded once (`%2F` → `/`), exactly like the legacy handler.
 * - `immutable` for a year (a new upload gets a new key), the R2 ETag, `nosniff`. SVG and any type that is not a
 *   raster image get `Content-Security-Policy: sandbox`: a stored SVG or HTML file can never run script on our origin.
 */
export const BLOG_IMAGE_PATH = '/api/blog/image/'
const RASTER = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'])

/** The R2 key of a blog image request path, or null (not under `blog/`, malformed, traversal). */
export const blogImageKeyOf = (pathname: string): string | null => {
  if (!pathname.startsWith(BLOG_IMAGE_PATH)) return null
  const encoded = pathname.slice(BLOG_IMAGE_PATH.length)
  if (encoded === '' || encoded.includes('/')) return null
  // Malformed or non-UTF-8 escapes (`%FF`) are null, never a URIError.
  const key = decodeComponent(encoded)
  if (key === null || !key.startsWith('blog/') || key.split('/').some((part) => part === '..' || part === '.' || part === '') || key.includes('\\')) return null
  return key
}

const CACHE_CONTROL = 'public, max-age=31536000, immutable'
const bareEtag = (etag: string) => etag.trim().replace(/^W\//, '').replace(/"/g, '')

/** Whether an `If-None-Match` header names this ETag (weak comparison, RFC 9110 §13.1.2; `*` matches any). */
const noneMatch = (header: string, etag: string) => header.split(',').some((tag) => tag.trim() === '*' || bareEtag(tag) === bareEtag(etag))

const headersOf = ({ contentType, etag, size }: ObjectInfo): Record<string, string> => {
  // Legacy default: objects stored without a type were served as JPEG.
  const type = (contentType ?? 'image/jpeg').toLowerCase()
  return {
    'content-type': type,
    'content-length': String(size),
    'cache-control': CACHE_CONTROL,
    etag: `"${bareEtag(etag)}"`,
    'x-content-type-options': 'nosniff',
    ...(RASTER.has(type.split(';')[0]?.trim() ?? '') ? {} : { 'content-security-policy': 'sandbox' }),
  }
}

/**
 * HEAD and a revalidation (`If-None-Match`) read only the object's metadata: no R2 body is opened that nobody reads
 * (review 2026-12-07 S-F12), and a matching ETag is a 304 without the bytes.
 */
export const blogImage = (request: Request) =>
  Effect.gen(function* () {
    const key = blogImageKeyOf(new URL(request.url).pathname)
    if (key === null) return yield* new ResourceUnavailable()
    const storage = yield* Storage
    const ifNoneMatch = request.headers.get('if-none-match')
    if (request.method === 'HEAD' || ifNoneMatch !== null) {
      const info = yield* storage.head(key)
      if (Option.isNone(info)) return yield* new ResourceUnavailable()
      if (ifNoneMatch !== null && noneMatch(ifNoneMatch, info.value.etag)) {
        return new Response(null, { status: 304, headers: { etag: `"${bareEtag(info.value.etag)}"`, 'cache-control': CACHE_CONTROL } })
      }
      if (request.method === 'HEAD') return new Response(null, { status: 200, headers: headersOf(info.value) })
    }
    const object = yield* storage.get(key)
    if (Option.isNone(object)) return yield* new ResourceUnavailable()
    return new Response(object.value.body, { status: 200, headers: headersOf(object.value) })
  })

export const blogImageResponse = (request: Request, layer: Layer.Layer<Storage, AppError>, meta: RequestMeta) =>
  handle(blogImage(request), layer, meta)
