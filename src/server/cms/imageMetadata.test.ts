import { describe, expect, it } from 'vitest'
import { jpegBytes, pngBytes, webpBytes } from '../testing/cmsImages'
import { readImageInfo } from './imageInfo'
import { displaySize, stripMetadata } from './imageMetadata'

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0))
const be16 = (n: number) => [(n >>> 8) & 255, n & 255]
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const le16 = (n: number) => [n & 255, (n >>> 8) & 255]
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]
const text = (bytes: Uint8Array) => String.fromCharCode(...bytes)
const SECRETS = ['GPS 41.0082 N', 'Canon EOS', 'xmpmeta', 'IPTC-byline', 'my comment', 'appended-gainmap', 'pngtext', 'webpxmp', 'trailer']
const leaks = (bytes: Uint8Array) => SECRETS.filter((s) => text(bytes).includes(s))

/** Little-endian TIFF: Make (ASCII, out of line), Orientation, then a GPS-like string. */
const tiffLE = (orientation: number) => {
  const make = ascii('Canon EOS\0')
  const ifd = [...le16(2), ...le16(0x010f), ...le16(2), ...le32(make.length), ...le32(8 + 2 + 24 + 4), ...le16(0x0112), ...le16(3), ...le32(1), ...le16(orientation), 0, 0, ...le32(0)]
  return [...ascii('II'), 42, 0, ...le32(8), ...ifd, ...make, ...ascii('GPS 41.0082 N')]
}
/** Big-endian TIFF with Orientation as the second entry. */
const tiffBE = (orientation: number) => [...ascii('MM'), 0, 42, ...be32(8), ...be16(2), ...be16(0x0110), ...be16(2), ...be32(4), ...ascii('EOS\0'), ...be16(0x0112), ...be16(3), ...be32(1), ...be16(orientation), 0, 0, ...be32(0), ...ascii('GPS 41.0082 N')]

const segment = (marker: number, payload: ReadonlyArray<number>) => [0xff, marker, ...be16(payload.length + 2), ...payload]
const DQT = segment(0xdb, [0, ...Array.from({ length: 64 }, (_, i) => i + 1)])
const SOF0 = segment(0xc0, [8, ...be16(480), ...be16(640), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
const DHT = segment(0xc4, [0, ...Array.from({ length: 16 }, () => 0xff)])
const SOS = segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0])
// Entropy data with byte stuffing (FF 00), a restart marker and fill bytes before the next marker.
const SCAN = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0x00, 0x78, 0xff, 0xff]
const ICC = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1, ...ascii('icc-data')])
const APP0 = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])

const photo = (orientation: number) =>
  new Uint8Array([
    0xff, 0xd8,
    ...APP0,
    ...segment(0xe1, [...ascii('Exif'), 0, 0, ...tiffLE(orientation)]),
    ...segment(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/'), 0, ...ascii('<x:xmpmeta/>')]),
    ...ICC,
    ...segment(0xe2, [...ascii('MPF'), 0, ...ascii('appended-gainmap')]),
    ...segment(0xed, [...ascii('Photoshop 3.0'), 0, ...ascii('IPTC-byline')]),
    ...segment(0xfe, ascii('my comment')),
    ...DQT,
    ...SOF0,
    ...DHT,
    ...SOS,
    ...SCAN,
    0xff, 0xd9,
    // A second image appended after EOI (a gain map), with its own metadata.
    0xff, 0xd8, ...segment(0xe1, [...ascii('Exif'), 0, 0, ...tiffLE(1)]), ...ascii('appended-gainmap'), 0xff, 0xd9, ...ascii('trailer'),
  ])

describe('stripMetadata: JPEG', () => {
  it('drops EXIF, XMP, IPTC, comments, non-ICC APP2 and what follows EOI; keeps tables, frame, scan, JFIF and ICC', () => {
    const out = stripMetadata(photo(1), 'image/jpeg')
    expect(out?.orientation).toBe(1)
    const expected = new Uint8Array([0xff, 0xd8, ...APP0, ...ICC, ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN, 0xff, 0xd9])
    expect(out?.bytes).toEqual(expected)
    expect(leaks(out?.bytes ?? new Uint8Array())).toEqual([])
    expect(readImageInfo(out?.bytes ?? new Uint8Array())).toEqual({ ok: true, mime: 'image/jpeg', width: 640, height: 480 })
  })

  it('drops a JFXX thumbnail (with its own EXIF), non-Adobe APP14 and reserved or unknown markers; keeps Adobe APP14', () => {
    const ADOBE = segment(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, 1])
    const source = new Uint8Array([
      0xff, 0xd8,
      ...APP0,
      ...segment(0xe0, [...ascii('JFXX'), 0, 0x10, 0xff, 0xd8, ...segment(0xe1, [...ascii('Exif'), 0, 0, ...tiffLE(1)]), 0xff, 0xd9]),
      ...ADOBE,
      ...segment(0xee, ascii('GPS 41.0082 N')),
      ...segment(0xf5, ascii('my comment')),
      ...segment(0xc8, ascii('trailer')),
      ...DQT,
      ...SOF0,
      ...DHT,
      ...SOS,
      ...SCAN,
      0xff, 0xd9,
    ])
    const out = stripMetadata(source, 'image/jpeg')
    expect(out?.bytes).toEqual(new Uint8Array([0xff, 0xd8, ...APP0, ...ADOBE, ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN, 0xff, 0xd9]))
    expect(leaks(out?.bytes ?? new Uint8Array())).toEqual([])
    expect(text(out?.bytes ?? new Uint8Array()).includes('Exif')).toBe(false)
  })

  it('writes the orientation back as a minimal EXIF after APP0, read from either byte order', () => {
    for (const tiff of [tiffLE(6), tiffBE(6)]) {
      const source = new Uint8Array([0xff, 0xd8, ...APP0, ...segment(0xe1, [...ascii('Exif'), 0, 0, ...tiff]), ...SOF0, ...SOS, ...SCAN, 0xff, 0xd9])
      const out = stripMetadata(source, 'image/jpeg')
      expect(out?.orientation).toBe(6)
      const bytes = out?.bytes ?? new Uint8Array()
      expect(leaks(bytes)).toEqual([])
      const exif = segment(0xe1, [...ascii('Exif'), 0, 0, ...ascii('MM'), 0, 42, ...be32(8), ...be16(1), ...be16(0x0112), ...be16(3), ...be32(1), ...be16(6), 0, 0, ...be32(0)])
      expect(bytes.slice(2 + APP0.length, 2 + APP0.length + exif.length)).toEqual(new Uint8Array(exif))
      // Stripping again changes nothing (the dedupe hash is stable).
      expect(stripMetadata(bytes, 'image/jpeg')).toEqual(out)
    }
    // Without APP0 the EXIF goes right after SOI; orientation 1 and junk values write nothing back.
    const bare = stripMetadata(new Uint8Array([0xff, 0xd8, ...segment(0xe1, [...ascii('Exif'), 0, 0, ...tiffLE(8)]), ...SOF0, 0xff, 0xd9]), 'image/jpeg')
    expect(bare?.bytes.slice(0, 4)).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe1]))
    expect(stripMetadata(new Uint8Array([0xff, 0xd8, ...segment(0xe1, [...ascii('Exif'), 0, 0, ...tiffLE(9)]), ...SOF0, 0xff, 0xd9]), 'image/jpeg')?.orientation).toBe(1)
  })

  it('keeps the test fixtures and a truncated scan; refuses broken segment structure', () => {
    expect(stripMetadata(jpegBytes(800, 600), 'image/jpeg')?.bytes).toEqual(jpegBytes(800, 600))
    const truncated = new Uint8Array([0xff, 0xd8, ...SOF0, ...SOS, 0x12, 0x34])
    expect(stripMetadata(truncated, 'image/jpeg')?.bytes).toEqual(truncated)
    expect(stripMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x10, 0x00, 1, 2]), 'image/jpeg')).toBeNull()
    expect(stripMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x01, 1, 2]), 'image/jpeg')).toBeNull()
    expect(stripMetadata(new Uint8Array([0xff, 0xd8, 0x00, 0xe1, 0x00, 0x02]), 'image/jpeg')).toBeNull()
  })
})

const chunk = (type: string, data: ReadonlyArray<number>) => [...be32(data.length), ...ascii(type), ...data, 0, 0, 0, 0]
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const IHDR = chunk('IHDR', [...be32(300), ...be32(200), 8, 6, 0, 0, 0])

describe('stripMetadata: PNG', () => {
  it('drops text, time, eXIf and unknown ancillary chunks and anything after IEND; keeps display chunks', () => {
    const kept = [...chunk('iCCP', ascii('icc')), ...chunk('pHYs', [0, 0, 0, 1, 0, 0, 0, 1, 1]), ...chunk('PLTE', [1, 2, 3]), ...chunk('tRNS', [0]), ...chunk('IDAT', [9, 9, 9]), ...chunk('IDAT', [8])]
    const source = new Uint8Array([
      ...SIGNATURE,
      ...IHDR,
      ...chunk('tEXt', ascii('Author\0pngtext')),
      ...chunk('iTXt', ascii('XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>')),
      ...chunk('zTXt', ascii('Comment\0\0my comment')),
      ...chunk('eXIf', tiffLE(1)),
      ...chunk('tIME', [7, 234, 1, 1, 0, 0, 0]),
      ...chunk('caBX', ascii('GPS 41.0082 N')),
      ...kept.slice(0, 33),
      ...kept.slice(33),
      ...chunk('IEND', []),
      ...ascii('trailer'),
    ])
    const out = stripMetadata(source, 'image/png')
    expect(out).toEqual({ bytes: new Uint8Array([...SIGNATURE, ...IHDR, ...kept, ...chunk('IEND', [])]), orientation: 1 })
    expect(stripMetadata(pngBytes(100, 50, 3), 'image/png')?.bytes).toEqual(pngBytes(100, 50, 3))
  })

  it('keeps the orientation as a minimal eXIf right after IHDR with a valid CRC', () => {
    const out = stripMetadata(new Uint8Array([...SIGNATURE, ...IHDR, ...chunk('eXIf', tiffBE(8)), ...chunk('IDAT', [1]), ...chunk('IEND', [])]), 'image/png')
    expect(out?.orientation).toBe(8)
    const bytes = out?.bytes ?? new Uint8Array()
    expect(leaks(bytes)).toEqual([])
    const at = SIGNATURE.length + IHDR.length
    expect(text(bytes.slice(at + 4, at + 8))).toBe('eXIf')
    expect(bytes.slice(at, at + 4)).toEqual(new Uint8Array(be32(26)))
    // CRC-32 of "eXIf" + the 26-byte TIFF, computed independently (zlib).
    expect(Array.from(bytes.slice(at + 8 + 26, at + 12 + 26))).toEqual(be32(0x86583034))
  })

  it('refuses an unknown critical chunk (decoders would reject the file)', () => {
    const source = new Uint8Array([...SIGNATURE, ...IHDR, ...chunk('ABCD', ascii('GPS 41.0082 N')), ...chunk('IDAT', [1]), ...chunk('IEND', [])])
    expect(stripMetadata(source, 'image/png')).toBeNull()
  })

  it('refuses a chunk that runs past the end', () => {
    expect(stripMetadata(new Uint8Array([...SIGNATURE, ...IHDR, ...be32(1000), ...ascii('IDAT'), 1, 2]), 'image/png')).toBeNull()
    expect(stripMetadata(new Uint8Array([...SIGNATURE, ...IHDR, 0, 0]), 'image/png')).toBeNull()
  })
})

const riffChunk = (type: string, data: ReadonlyArray<number>) => [...ascii(type), ...le32(data.length), ...data, ...(data.length % 2 === 1 ? [0] : [])]
const riff = (chunks: ReadonlyArray<number>, extra: ReadonlyArray<number> = []) => new Uint8Array([...ascii('RIFF'), ...le32(chunks.length + 4), ...ascii('WEBP'), ...chunks, ...extra])
const vp8x = (flags: number) => riffChunk('VP8X', [flags, 0, 0, 0, 99, 0, 0, 49, 0, 0])
const VP8L = riffChunk('VP8L', [0x2f, 99, 64, 12, 0, 7, 7])

describe('stripMetadata: WebP', () => {
  it('drops EXIF, XMP and unknown chunks, fixes the VP8X flags and the RIFF size, keeps the orientation', () => {
    const source = riff([...vp8x(0x20 | 0x08 | 0x04), ...riffChunk('ICCP', ascii('icc')), ...VP8L, ...riffChunk('EXIF', tiffLE(6)), ...riffChunk('XMP ', ascii('webpxmp')), ...riffChunk('ABCD', ascii('trailer'))], ascii('trailer'))
    const out = stripMetadata(source, 'image/webp')
    expect(out?.orientation).toBe(6)
    const minimal = [...ascii('MM'), 0, 42, ...be32(8), ...be16(1), ...be16(0x0112), ...be16(3), ...be32(1), ...be16(6), 0, 0, ...be32(0)]
    expect(out?.bytes).toEqual(riff([...vp8x(0x20 | 0x08), ...riffChunk('ICCP', ascii('icc')), ...VP8L, ...riffChunk('EXIF', minimal)]))
    expect(readImageInfo(out?.bytes ?? new Uint8Array())).toEqual({ ok: true, mime: 'image/webp', width: 100, height: 50 })
  })

  it('clears the flags without orientation, keeps simple files and fixtures, refuses a chunk past the RIFF end', () => {
    const out = stripMetadata(riff([...vp8x(0x08 | 0x04), ...VP8L, ...riffChunk('EXIF', tiffLE(1)), ...riffChunk('XMP ', ascii('webpxmp'))]), 'image/webp')
    expect(out).toEqual({ bytes: riff([...vp8x(0), ...VP8L]), orientation: 1 })
    // A simple (non-VP8X) file cannot carry EXIF: the orientation is not kept and not reported.
    expect(stripMetadata(riff([...VP8L, ...riffChunk('EXIF', tiffLE(6))]), 'image/webp')).toEqual({ bytes: riff(VP8L), orientation: 1 })
    expect(stripMetadata(webpBytes(1200, 630), 'image/webp')?.bytes).toEqual(webpBytes(1200, 630))
    expect(stripMetadata(riff([...ascii('VP8L'), ...le32(500), 1, 2]), 'image/webp')).toBeNull()
    expect(stripMetadata(riff([]), 'image/webp')).toBeNull()
  })
})

describe('displaySize', () => {
  it('swaps width and height for orientations 5–8 only', () => {
    expect(displaySize({ width: 640, height: 480 }, 1)).toEqual({ width: 640, height: 480 })
    expect(displaySize({ width: 640, height: 480 }, 3)).toEqual({ width: 640, height: 480 })
    expect(displaySize({ width: 640, height: 480 }, 6)).toEqual({ width: 480, height: 640 })
    expect(displaySize({ width: 640, height: 480 }, 8)).toEqual({ width: 480, height: 640 })
  })
})

describe('stripMetadata: cost', () => {
  it('a 5 MB JPEG scan is one pass (well under the request budget)', () => {
    const exif = segment(0xe1, [...ascii('Exif'), 0, 0, ...tiffLE(6)])
    const head = [0xff, 0xd8, ...APP0, ...exif, ...SOF0, ...SOS]
    const source = new Uint8Array(5 * 1024 * 1024)
    source.set(head)
    for (let i = head.length; i < source.length - 2; i++) source[i] = (i * 31) & 0xfe
    for (let i = head.length; i < source.length - 3; i += 251) source.set([0xff, 0x00], i)
    source.set([0xff, 0xd9], source.length - 2)
    const started = performance.now()
    const out = stripMetadata(source, 'image/jpeg')
    expect(performance.now() - started).toBeLessThan(100)
    // Only the EXIF segment changed: the full one became the 36-byte orientation-only one.
    expect(out?.bytes.length).toBe(source.length - exif.length + 36)
  })
})
