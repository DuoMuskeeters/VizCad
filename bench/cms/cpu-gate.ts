/**
 * CPU gate (docs/12 §7.5 item 1), measured locally in Node (V8, like workerd):
 *   node bench/cms/cpu-gate.ts
 * 1. `renderMarkdown` (+ the render-marker pass the publish adds) on the longest fixture post and on synthetic posts
 *    of growing size (tables, many headings, links and images: the §7.5 worst case shape).
 * 2. The image upload's per-request work on a 5 MB body: magic bytes, header dimensions, SHA-256 (WebCrypto).
 * 3. The same plus metadata removal (`stripMetadata`) on a JPEG with EXIF, byte-stuffed entropy data and restarts, and
 *    on a PNG of 64 KiB IDAT chunks (the per-chunk walk).
 * Prints the median and p95 of warm runs (the first runs JIT-compile and are dropped). Results go in docs/12 §7.5.
 */
import { performance } from 'node:perf_hooks'
import { readImageInfo } from '../../src/server/cms/imageInfo.ts'
import { stripMetadata } from '../../src/server/cms/imageMetadata.ts'
import { renderMarkdown } from '../../src/server/cms/markdown.ts'
import { STEP_POST } from '../../scripts/fixtures/blogLegacySample.ts'

const WARMUP = 20
const RUNS = 60

const stats = (samples: Array<number>) => {
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
  return { median: at(0.5), p95: at(0.95) }
}

const time = async (fn: () => unknown | Promise<unknown>) => {
  for (let i = 0; i < WARMUP; i++) await fn()
  const samples: Array<number> = []
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now()
    await fn()
    samples.push(performance.now() - start)
  }
  return stats(samples)
}

const img = (n: number) => `/api/blog/image/${encodeURIComponent(`blog/a/01J${String(n).padStart(23, '0')}.webp`)}`

/** One ~1.1 KB block of the worst-case shape: headings, a table, links, an image, a list, code, emphasis. */
const block = (i: number) => `## Section ${i}: tolerances and fits

A **STEP** file keeps exact geometry; an _IGES_ file keeps surfaces. See [the ISO page](https://www.iso.org/standard/${i}.html), [our guide](/blog/step-vs-iges) and [mail us](mailto:hello@viz-cad.com).

![Assembly tree ${i}](${img(i)})

### Checklist ${i}

- [x] Solids and surfaces with exact curvature
- [ ] The assembly structure, with part names
- Colours and ~~layers~~ when the exporter writes them

| Need | STEP | IGES | Mesh |
|---|---|---|---|
| Solids | Yes | Often no | No |
| Assembly tree | Yes | No | No |
| Old CAM software | Sometimes | Yes | Yes |

\`\`\`text
part-${i}.step -> upload -> open -> tree
\`\`\`

`

const synthetic = (bytes: number) => {
  let out = ''
  for (let i = 0; out.length < bytes; i++) out += block(i)
  return out.slice(0, bytes)
}

const neutralise = (html: string) => html.replaceAll('$RX(', '&#36;RX(').replaceAll('<!--$!-->', '&#x3C;!--$!-->')
const publishWork = (md: string) => () => neutralise(renderMarkdown(md, { locale: 'en' }).html)

const kb = (n: number) => `${Math.round(n / 1024)} KB`
const ms = (n: number) => n.toFixed(2)

console.log(`renderMarkdown (warm, ${RUNS} runs, median / p95 ms)`)
const fixture = await time(publishWork(STEP_POST))
console.log(`  longest fixture post (${STEP_POST.length} B): ${ms(fixture.median)} / ${ms(fixture.p95)}`)
for (const size of [8, 16, 24, 32, 48, 64, 100, 200]) {
  const md = synthetic(size * 1024)
  const r = await time(publishWork(md))
  console.log(`  synthetic ${kb(md.length)}: ${ms(r.median)} / ${ms(r.p95)}`)
}

console.log(`image upload checks (warm, ${RUNS} runs, median / p95 ms)`)
for (const mb of [1, 2, 3, 5]) {
  const body = new Uint8Array(mb * 1024 * 1024)
  for (let i = 0; i < body.length; i += 4096) body[i] = i & 255
  body.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const r = await time(async () => {
    const isPng = body[0] === 0x89 && body[1] === 0x50
    const view = new DataView(body.buffer)
    void (isPng && view.getUint32(16) + view.getUint32(20))
    await crypto.subtle.digest('SHA-256', body)
  })
  console.log(`  ${mb} MB: ${ms(r.median)} / ${ms(r.p95)}`)
}

const be16 = (n: number) => [(n >>> 8) & 255, n & 255]
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const segment = (marker: number, payload: ReadonlyArray<number>) => [0xff, marker, ...be16(payload.length + 2), ...payload]
const exifPayload = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, ...be32(8), ...be16(1), 0x01, 0x12, 0, 3, ...be32(1), 0, 6, 0, 0, ...be32(0), ...new Array<number>(8000).fill(65)]

/** A JPEG of `size` bytes: EXIF (8 KB, orientation 6), frame, then entropy data with FF00 stuffing and RST markers. */
const jpegOf = (size: number) => {
  const head = [0xff, 0xd8, ...segment(0xe1, exifPayload), ...segment(0xc0, [8, ...be16(3000), ...be16(4000), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), ...segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0])]
  const b = new Uint8Array(size)
  b.set(head)
  for (let i = head.length; i < size - 2; i++) b[i] = (i * 2654435761) >>> 24
  // Real entropy data: every 0xFF is followed by 0x00 (stuffing) or a restart marker.
  for (let i = head.length; i < size - 3; i++) if (b[i] === 0xff) b[++i] = i % 997 === 0 ? 0xd0 : 0
  b.set([0xff, 0xd9], size - 2)
  return b
}

/** A PNG of `size` bytes in 64 KiB IDAT chunks, with a text chunk to drop. */
const pngOf = (size: number) => {
  const b = new Uint8Array(size)
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), 0x49, 0x48, 0x44, 0x52, ...be32(3000), ...be32(2000), 8, 6, 0, 0, 0, 0, 0, 0, 0, ...be32(4), 0x74, 0x45, 0x58, 0x74, 65, 0, 66, 67, 0, 0, 0, 0]
  b.set(head)
  let i = head.length
  while (i + 12 < size - 12) {
    const length = Math.min(65536, size - 12 - i - 12)
    b.set([...be32(length), 0x49, 0x44, 0x41, 0x54], i)
    i += 12 + length
  }
  b.set([...be32(0), 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], i)
  return b.subarray(0, i + 12)
}

console.log(`image upload with metadata removal (warm, ${RUNS} runs, median / p95 ms; strip alone in brackets)`)
for (const [name, make] of [['JPEG', jpegOf], ['PNG', pngOf]] as const) {
  for (const mb of [1, 3, 5]) {
    const body = make(mb * 1024 * 1024)
    const info = readImageInfo(body)
    if (!info.ok || stripMetadata(body, info.mime) === null) throw new Error(`${name} fixture is not readable`)
    const strip = await time(() => stripMetadata(body, info.mime))
    const all = await time(async () => {
      const read = readImageInfo(body)
      if (!read.ok) return
      const out = stripMetadata(body, read.mime)
      if (out !== null) await crypto.subtle.digest('SHA-256', out.bytes)
    })
    console.log(`  ${name} ${mb} MB: ${ms(all.median)} / ${ms(all.p95)} (${ms(strip.median)} / ${ms(strip.p95)})`)
  }
}
