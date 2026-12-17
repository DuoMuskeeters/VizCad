import { type AdminAsset, ASSET_UPLOAD, type UploadResult } from '#/shared/cmsTypes'
import type { CmsResult } from './api'
import type { AdminText } from './text'
import { isOneOf } from '#/shared/domain'

/**
 * Image preparation before upload (docs/12 §7.3), in the browser. SVG and other types are refused here with the
 * reason; an image larger than 1600 px on its longest side (or over 5 MB) is scaled down and re-encoded as WebP, or
 * JPEG where the browser cannot encode WebP (Safari). An image wider than 800 px also gets an 800 px wide copy for
 * `srcset`, sent after it (`?variant=800&of={id}`). The server checks everything again.
 */

export type Prepared =
  | { readonly ok: true; readonly blob: Blob; readonly width: number; readonly height: number; readonly variant: Blob | null }
  | { readonly ok: false; readonly message: (text: AdminText) => string }

interface Size {
  readonly width: number
  readonly height: number
}

/** The size after scaling the longest side down to `max` (never up). */
export const scaledSize = (size: Size, max: number = ASSET_UPLOAD.scaleTo): Size => {
  const scale = Math.min(1, max / Math.max(size.width, size.height))
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) }
}

/** The copy's size: exactly 800 px wide with the same aspect ratio, or null for an image 800 px wide or less. */
export const variantSize = (size: Size): Size | null =>
  size.width > ASSET_UPLOAD.variantWidth
    ? { width: ASSET_UPLOAD.variantWidth, height: Math.max(1, Math.round((size.height * ASSET_UPLOAD.variantWidth) / size.width)) }
    : null

const toBlob = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.86))

/** Draws the bitmap at `size` and encodes it as WebP, or JPEG when the browser returns something else (no encoder). */
const encode = async (bitmap: ImageBitmap, size: Size) => {
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, size.width, size.height)
  const webp = await toBlob(canvas, 'image/webp')
  // A browser without a WebP encoder returns PNG instead: JPEG is smaller then.
  return webp !== null && webp.type === 'image/webp' ? webp : toBlob(canvas, 'image/jpeg')
}

export const prepareImage = async (file: File): Promise<Prepared> => {
  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) return { ok: false, message: (t) => t.assets.svgRefused }
  if (!isOneOf(ASSET_UPLOAD.types)(file.type)) return { ok: false, message: (t) => t.assets.typeRefused }
  let bitmap: ImageBitmap
  try {
    // The EXIF orientation is applied (the default): sizes here are the displayed ones, as the server stores them.
    bitmap = await createImageBitmap(file)
  } catch {
    return { ok: false, message: (t) => t.assets.dimensions }
  }
  try {
    const original = { width: bitmap.width, height: bitmap.height }
    const keep = Math.max(original.width, original.height) <= ASSET_UPLOAD.scaleTo && file.size <= ASSET_UPLOAD.bytes
    const size = keep ? original : scaledSize(original)
    const blob = keep ? file : await encode(bitmap, size)
    if (blob === null) return { ok: false, message: (t) => t.assets.dimensions }
    if (blob.size > ASSET_UPLOAD.bytes) return { ok: false, message: (t) => t.assets.tooLarge }
    const copy = variantSize(size)
    // The copy is optional: an encoder failure leaves the image without one.
    const variant = copy === null ? null : await encode(bitmap, copy).catch(() => null)
    return { ok: true, blob, ...size, variant }
  } finally {
    bitmap.close()
  }
}

export type Upload = (image: Blob, variantOf?: string) => Promise<CmsResult<UploadResult>>

/**
 * Uploads the image, then its 800 px copy when the stored image has none yet and is wider than 800 px. The copy is
 * best effort: `variant` says what happened, and the image is usable either way (no `srcset` without a copy).
 */
export const uploadPrepared = async (
  prepared: Extract<Prepared, { ok: true }>,
  upload: Upload,
): Promise<{ readonly result: CmsResult<UploadResult>; readonly variant: 'stored' | 'skipped' | 'failed' }> => {
  const result = await upload(prepared.blob)
  if (!result.ok) return { result, variant: 'skipped' }
  const asset: AdminAsset = result.data.asset
  if (prepared.variant === null || asset.variant !== null || asset.width <= ASSET_UPLOAD.variantWidth) return { result, variant: 'skipped' }
  const copy = await upload(prepared.variant, asset.id)
  return copy.ok ? { result: { ok: true, data: { ...result.data, asset: copy.data.asset } }, variant: 'stored' } : { result, variant: 'failed' }
}
