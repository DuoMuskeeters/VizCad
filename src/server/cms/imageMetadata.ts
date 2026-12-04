/**
 * Removes metadata from an uploaded CMS image (docs/12 6c-2 open items): EXIF (GPS, camera, dates), XMP, IPTC,
 * comments, text chunks and anything appended after the image. Byte level and pure: segments and chunks are copied or
 * dropped, nothing is decoded, so the pixels stay as they are and the cost is one pass over the bytes (bench/cms).
 *
 * - **Kept:** what decoding and colour need. JPEG: tables, frame, scans, JFIF (APP0), ICC profile (APP2 `ICC_PROFILE`),
 *   Adobe (APP14). PNG: critical chunks and a list of display chunks (transparency, colour, ICC, physical size,
 *   animation). WebP: image, alpha, animation and ICC chunks.
 * - **Orientation:** a phone photo is often stored sideways with an EXIF orientation. Dropping it would turn the photo,
 *   so a minimal EXIF holding only the orientation is written back. `orientation` (1–8) lets the caller swap width and
 *   height for 5–8, the values browsers display rotated by 90°.
 * - **Malformed** structure (a length past the end, a JPEG segment not starting with 0xFF) is `null`: refused rather
 *   than stored with what it may hide.
 */
import type { AssetMime } from './imageInfo'

export interface Stripped {
  readonly bytes: Uint8Array
  /** EXIF orientation of the original (1 when it had none); kept in the output when it is not 1. */
  readonly orientation: number
}

const u16be = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0)
const u32be = (b: Uint8Array, i: number) => (((b[i] ?? 0) << 24) >>> 0) + ((b[i + 1] ?? 0) << 16) + ((b[i + 2] ?? 0) << 8) + (b[i + 3] ?? 0)
const u16le = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8)
const u32le = (b: Uint8Array, i: number) => ((b[i] ?? 0) | ((b[i + 1] ?? 0) << 8) | ((b[i + 2] ?? 0) << 16)) + (b[i + 3] ?? 0) * 0x1000000
const fourcc = (b: Uint8Array, i: number) => String.fromCharCode(b[i] ?? 0, b[i + 1] ?? 0, b[i + 2] ?? 0, b[i + 3] ?? 0)
const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0))
const startsAt = (b: Uint8Array, i: number, signature: ReadonlyArray<number>) => signature.every((byte, k) => b[i + k] === byte)

const concat = (parts: ReadonlyArray<Uint8Array>) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// EXIF orientation

const EXIF_HEADER = [...ascii('Exif'), 0, 0]

/** The orientation (tag 0x0112 in IFD0) of TIFF-structured EXIF in `b[start, end)`, 1 when absent or unreadable. */
const orientationOf = (b: Uint8Array, start: number, end: number) => {
  const t = startsAt(b, start, EXIF_HEADER) ? start + 6 : start
  if (end - t < 8) return 1
  const little = b[t] === 0x49 && b[t + 1] === 0x49
  if (!little && !(b[t] === 0x4d && b[t + 1] === 0x4d)) return 1
  const u16 = little ? u16le : u16be
  const ifd = t + (little ? u32le : u32be)(b, t + 4)
  if (ifd + 2 > end) return 1
  const entries = u16(b, ifd)
  for (let k = 0; k < entries; k++) {
    const entry = ifd + 2 + k * 12
    if (entry + 12 > end) return 1
    if (u16(b, entry) === 0x0112) {
      const value = u16(b, entry + 8)
      return value >= 1 && value <= 8 ? value : 1
    }
  }
  return 1
}

/** Big-endian TIFF with one IFD0 entry: Orientation (SHORT) = `orientation`. */
const orientationTiff = (orientation: number) => new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0])

// ---------------------------------------------------------------------------------------------------------------------
// JPEG

const ICC_PROFILE = [...ascii('ICC_PROFILE'), 0]

const JFIF = [...ascii('JFIF'), 0]
const ADOBE = [...ascii('Adobe')]

/** Frame and table markers a decoder needs: SOFn and DHT/DAC (C0–CF, not the reserved C8), SOS, DQT, DNL, DRI. */
const JPEG_STRUCTURAL = (marker: number) => (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc8) || marker === 0xda || marker === 0xdb || marker === 0xdc || marker === 0xdd

/**
 * A whitelist: APP0 only as JFIF (a JFXX extension can carry a thumbnail JPEG with its own EXIF), APP2 only for the ICC
 * profile, APP14 only as Adobe (colour transform), and the structural markers. Every other APPn, COM, and reserved or
 * unknown marker (JPGn, F0–FD, DHP/EXP) is dropped, so no payload can ride along in a segment we don't understand.
 */
const keepJpegSegment = (b: Uint8Array, marker: number, payload: number) => {
  if (marker === 0xe0) return startsAt(b, payload, JFIF)
  if (marker === 0xe2) return startsAt(b, payload, ICC_PROFILE)
  if (marker === 0xee) return startsAt(b, payload, ADOBE)
  return JPEG_STRUCTURAL(marker)
}

/** End of the entropy-coded data starting at `i`: the next 0xFF that is not stuffing (FF00), a restart or fill. */
const entropyEnd = (b: Uint8Array, i: number) => {
  for (let j = i; ; ) {
    j = b.indexOf(0xff, j)
    if (j === -1 || j + 1 >= b.length) return b.length
    const next = b[j + 1] ?? 0
    if (next === 0xff) j += 1
    else if (next === 0 || (next >= 0xd0 && next <= 0xd7)) j += 2
    else return j
  }
}

const jpeg = (b: Uint8Array): Stripped | null => {
  const parts: Array<Uint8Array> = [b.subarray(0, 2)]
  let orientation = 1
  // The orientation EXIF goes right after SOI and the JFIF APP0 that may follow it.
  let exifAt = 1
  let i = 2
  while (i < b.length) {
    if (b[i] !== 0xff) return null
    const marker = b[i + 1] ?? 0
    if (marker === 0xff) {
      i += 1
      continue
    }
    if (marker === 0xd9) {
      // EOI: anything after it (an appended preview, a gain map with its own EXIF, a trailer) is dropped.
      parts.push(b.subarray(i, i + 2))
      break
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(b.subarray(i, i + 2))
      i += 2
      continue
    }
    const end = i + 2 + u16be(b, i + 2)
    if (i + 4 > b.length || end < i + 4 || end > b.length) return null
    if (marker === 0xe1 && orientation === 1 && startsAt(b, i + 4, EXIF_HEADER)) orientation = orientationOf(b, i + 4, end)
    if (keepJpegSegment(b, marker, i + 4)) {
      parts.push(b.subarray(i, end))
      if (marker === 0xe0 && exifAt === parts.length - 1) exifAt = parts.length
    }
    i = end
    if (marker === 0xda) {
      const scanEnd = entropyEnd(b, i)
      parts.push(b.subarray(i, scanEnd))
      i = scanEnd
    }
  }
  if (orientation !== 1) {
    const payload = [...EXIF_HEADER, ...orientationTiff(orientation)]
    parts.splice(exifAt, 0, new Uint8Array([0xff, 0xe1, ...[(payload.length + 2) >> 8, (payload.length + 2) & 255], ...payload]))
  }
  return { bytes: concat(parts), orientation }
}

// ---------------------------------------------------------------------------------------------------------------------
// PNG

/** Ancillary chunks kept: transparency, colour and HDR, physical size, histogram, animation (APNG). Critical ones always stay. */
const PNG_ANCILLARY_KEPT = new Set(['tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'mDCv', 'cLLI', 'cLLi', 'sBIT', 'bKGD', 'pHYs', 'hIST', 'sPLT', 'acTL', 'fcTL', 'fdAT'])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 255] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]

const pngChunk = (type: string, data: Uint8Array) => {
  const typed = new Uint8Array([...ascii(type), ...data])
  return new Uint8Array([...be32(data.length), ...typed, ...be32(crc32(typed))])
}

const PNG_CRITICAL = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND'])

const png = (b: Uint8Array): Stripped | null => {
  const parts: Array<Uint8Array> = [b.subarray(0, 8)]
  let orientation = 1
  let exifAt = -1
  let i = 8
  while (i < b.length) {
    if (i + 12 > b.length) return null
    const length = u32be(b, i)
    const end = i + 12 + length
    if (end > b.length) return null
    const type = fourcc(b, i + 4)
    if (type === 'eXIf' && orientation === 1) orientation = orientationOf(b, i + 8, i + 8 + length)
    const critical = ((b[i + 4] ?? 0) & 0x20) === 0
    // An unknown critical chunk makes decoders refuse the file: reject it instead of storing a broken image.
    if (critical && !PNG_CRITICAL.has(type)) return null
    if (critical || PNG_ANCILLARY_KEPT.has(type)) parts.push(b.subarray(i, end))
    // eXIf must come before the image data: right after IHDR.
    if (type === 'IHDR') exifAt = parts.length
    i = end
    // Anything after IEND is dropped.
    if (type === 'IEND') break
  }
  if (orientation !== 1 && exifAt !== -1) parts.splice(exifAt, 0, pngChunk('eXIf', orientationTiff(orientation)))
  return { bytes: concat(parts), orientation }
}

// ---------------------------------------------------------------------------------------------------------------------
// WebP

/** Image, alpha, animation and ICC chunks. EXIF, XMP and unknown chunks are dropped. */
const WEBP_KEPT = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP'])
const VP8X_XMP = 0x04
const VP8X_EXIF = 0x08

const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]

const webp = (b: Uint8Array): Stripped | null => {
  // Bytes after the RIFF size are not part of the file.
  const riffEnd = Math.min(b.length, 8 + u32le(b, 4))
  const parts: Array<Uint8Array> = []
  let orientation = 1
  let vp8x: Uint8Array | null = null
  let i = 12
  while (i + 8 <= riffEnd) {
    const type = fourcc(b, i)
    const size = u32le(b, i + 4)
    if (i + 8 + size > riffEnd) return null
    // Chunks are padded to an even size; a missing final pad byte is tolerated.
    const end = Math.min(riffEnd, i + 8 + size + (size & 1))
    if (type === 'EXIF' && orientation === 1) orientation = orientationOf(b, i + 8, i + 8 + size)
    if (type === 'VP8X') {
      vp8x = b.slice(i, end)
      parts.push(vp8x)
    } else if (WEBP_KEPT.has(type)) parts.push(b.subarray(i, end))
    i = end
  }
  if (parts.length === 0) return null
  // Only the extended format can carry EXIF; its flags must match the chunks that remain.
  const keepOrientation = orientation !== 1 && vp8x !== null
  if (vp8x !== null && vp8x.length > 8) vp8x[8] = ((vp8x[8] ?? 0) & ~(VP8X_XMP | VP8X_EXIF)) | (keepOrientation ? VP8X_EXIF : 0)
  if (keepOrientation) {
    const tiff = orientationTiff(orientation)
    parts.push(new Uint8Array([...ascii('EXIF'), ...le32(tiff.length), ...tiff]))
  }
  const body = concat(parts)
  const header = new Uint8Array([...ascii('RIFF'), ...le32(body.length + 4), ...ascii('WEBP')])
  return { bytes: concat([header, body]), orientation: keepOrientation ? orientation : 1 }
}

/** The image without its metadata (see the module comment), or `null` when its structure is broken. */
export const stripMetadata = (bytes: Uint8Array, mime: AssetMime): Stripped | null =>
  mime === 'image/jpeg' ? jpeg(bytes) : mime === 'image/png' ? png(bytes) : webp(bytes)

/** Orientations 5–8 turn the image by 90°: the displayed width is the stored height. */
export const displaySize = (size: { readonly width: number; readonly height: number }, orientation: number) =>
  orientation >= 5 ? { width: size.height, height: size.width } : { width: size.width, height: size.height }
