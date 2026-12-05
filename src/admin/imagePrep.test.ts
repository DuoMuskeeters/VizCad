// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdminAsset, UploadResult } from '#/shared/cmsTypes'
import type { CmsResult } from './api'
import { prepareImage, scaledSize, type Upload, uploadPrepared, variantSize } from './imagePrep'

const asset = (overrides: Partial<AdminAsset> = {}): AdminAsset => ({
  id: 'a1', url: '/api/blog/image/blog%2Fa%2Fa1.webp', mime: 'image/webp', bytes: 1, width: 1600, height: 900, alt: null, createdAt: 0, inUse: false, variant: null, ...overrides,
})
const ok = (a: AdminAsset, duplicate = false): CmsResult<UploadResult> => ({ ok: true, data: { asset: a, duplicate } })

describe('sizes', () => {
  it('scales the longest side to 1600 (never up) and makes an exact 800 px wide copy only for wider images', () => {
    expect(scaledSize({ width: 3200, height: 1800 })).toEqual({ width: 1600, height: 900 })
    expect(scaledSize({ width: 1000, height: 3000 })).toEqual({ width: 533, height: 1600 })
    expect(scaledSize({ width: 640, height: 480 })).toEqual({ width: 640, height: 480 })
    expect(variantSize({ width: 1600, height: 900 })).toEqual({ width: 800, height: 450 })
    expect(variantSize({ width: 1500, height: 1001 })).toEqual({ width: 800, height: 534 })
    expect(variantSize({ width: 801, height: 1 })).toEqual({ width: 800, height: 1 })
    expect(variantSize({ width: 800, height: 600 })).toBeNull()
  })
})

describe('uploadPrepared', () => {
  const image = new Blob(['i'], { type: 'image/webp' })
  const copy = new Blob(['c'], { type: 'image/webp' })
  const prepared = { ok: true as const, blob: image, width: 1600, height: 900, variant: copy }

  it('uploads the image, then its copy with the image id; the answer carries the copy URL', async () => {
    const calls: Array<[Blob, string | undefined]> = []
    const upload: Upload = async (blob, of) => {
      calls.push([blob, of])
      return of === undefined ? ok(asset()) : ok(asset({ variant: '/api/blog/image/blog%2Fa%2Fa1-800.webp' }))
    }
    const { result, variant } = await uploadPrepared(prepared, upload)
    expect(calls).toEqual([[image, undefined], [copy, 'a1']])
    expect(variant).toBe('stored')
    expect(result.ok && result.data.asset.variant).toBe('/api/blog/image/blog%2Fa%2Fa1-800.webp')
  })

  it('skips the copy when there is none, the stored image already has one, or is 800 px wide or less; a failed image sends nothing more', async () => {
    const upload = vi.fn<Upload>(async () => ok(asset()))
    expect((await uploadPrepared({ ...prepared, variant: null }, upload)).variant).toBe('skipped')
    upload.mockResolvedValueOnce(ok(asset({ variant: '/x' }), true))
    expect((await uploadPrepared(prepared, upload)).variant).toBe('skipped')
    upload.mockResolvedValueOnce(ok(asset({ width: 800 })))
    expect((await uploadPrepared(prepared, upload)).variant).toBe('skipped')
    upload.mockResolvedValueOnce({ ok: false, status: 415, error: 'UnsupportedFileType' })
    expect((await uploadPrepared(prepared, upload)).result.ok).toBe(false)
    expect(upload.mock.calls.every(([, of]) => of === undefined)).toBe(true)
  })

  it('a failed copy keeps the uploaded image (best effort)', async () => {
    const upload: Upload = async (_, of) => (of === undefined ? ok(asset()) : { ok: false, status: 422, error: 'InvalidAsset' })
    const { result, variant } = await uploadPrepared(prepared, upload)
    expect(variant).toBe('failed')
    expect(result.ok && result.data.asset.id).toBe('a1')
  })
})

describe('prepareImage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  /** jsdom has no bitmap decoding or canvas encoding: both are stubbed with the sizes and types a browser gives. */
  const stub = (size: { width: number; height: number }, encodes: ReadonlyArray<string>) => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ ...size, close })))
    const drawn: Array<[number, number, string]> = []
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done, type) {
      const out = encodes.includes(type ?? '') ? (type ?? 'image/png') : 'image/png'
      drawn.push([this.width, this.height, out])
      done(new Blob(['x'], { type: out }))
    })
    return { close, drawn }
  }

  it('keeps a small file as it is and still makes the 800 px WebP copy', async () => {
    const { close, drawn } = stub({ width: 1200, height: 900 }, ['image/webp', 'image/jpeg'])
    const file = new File(['f'], 'photo.jpg', { type: 'image/jpeg' })
    const prepared = await prepareImage(file)
    expect(prepared.ok && prepared.blob).toBe(file)
    expect(prepared.ok && prepared.variant?.type).toBe('image/webp')
    expect(drawn).toEqual([[800, 600, 'image/webp']])
    expect(close).toHaveBeenCalled()
  })

  it('scales a large image to 1600 and makes the copy as JPEG where WebP cannot be encoded (Safari)', async () => {
    const { drawn } = stub({ width: 4000, height: 2250 }, ['image/jpeg'])
    const prepared = await prepareImage(new File(['f'], 'big.png', { type: 'image/png' }))
    expect(prepared.ok && [prepared.width, prepared.height, prepared.blob.type, prepared.variant?.type]).toEqual([1600, 900, 'image/jpeg', 'image/jpeg'])
    expect(drawn.map(([w, h, type]) => [w, h, type])).toEqual([[1600, 900, 'image/png'], [1600, 900, 'image/jpeg'], [800, 450, 'image/png'], [800, 450, 'image/jpeg']])
  })

  it('no copy for an image 800 px wide or less; SVG is refused before decoding', async () => {
    const { drawn } = stub({ width: 640, height: 480 }, ['image/webp'])
    const prepared = await prepareImage(new File(['f'], 'small.png', { type: 'image/png' }))
    expect(prepared.ok && prepared.variant).toBeNull()
    expect(drawn).toEqual([])
    expect((await prepareImage(new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' }))).ok).toBe(false)
  })
})
