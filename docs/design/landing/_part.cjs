// Landing taslaklarındaki 3B parça çizimleri (inline SVG). Kullanım: node docs/design/landing/_part.cjs
// Aynı klasördeki HTML dosyalarında <!--@part:ANAHTAR-->...<!--/@part:ANAHTAR--> arasını yeniden yazar.
// Model: rulman yatağı montajı (gövde, mil, 4 cıvata). Ortografik izdüşüm, düz gölgelendirme, ressam algoritması
// (nesneler alttan üste ve uzaktan yakına çizilir; delik duvarları delik ağzına kırpılır).
const fs = require('fs')
const path = require('path')

const TAU = Math.PI * 2
const rad = (d) => (d * Math.PI) / 180
const r1 = (n) => Math.round(n * 10) / 10

// ---------- Kamera ----------
function camera(yawDeg, pitchDeg) {
  const t = rad(yawDeg), p = rad(pitchDeg)
  const ct = Math.cos(t), st = Math.sin(t), cp = Math.cos(p), sp = Math.sin(p)
  const rot = ([x, y, z]) => [x * ct - y * st, x * st + y * ct, z]
  const proj = (v) => { const [x, y, z] = rot(v); return [x, -(y * sp + z * cp), -(y * cp - z * sp)] } // svg x, svg y, yakınlık
  const normal = (n) => { const [x, y, z] = rot(n); return [x, y * sp + z * cp, -(y * cp - z * sp)] } // kamera: sağ, yukarı, bakana doğru
  return { proj, normal }
}

// ---------- Profiller ----------
const circle = (r, n, cx = 0, cy = 0, a0 = 0) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos(a0 + (i / n) * TAU), cy + r * Math.sin(a0 + (i / n) * TAU)])
function roundRect(w, h, r, seg = 6) {
  const pts = []
  const corners = [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 90], [-w / 2 + r, -h / 2 + r, 180], [w / 2 - r, -h / 2 + r, 270]]
  for (const [cx, cy, a] of corners) for (let i = 0; i <= seg; i++) { const t = rad(a + (90 * i) / seg); pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]) }
  return pts
}

// ---------- Geometri: katı = profil + delikler, z0..z1; isteğe bağlı üst pah ----------
// Her katı bir "parça" adına bağlı (seçim rengi için).
function solid({ part, outer, holes = [], z0, z1, chamfer = 0, blindHoles = [], material = 'steel' }) {
  return { part, outer, holes, z0, z1, chamfer, blindHoles, material, center: centroid(outer) }
}
const centroid = (pts) => pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0])

// ---------- Işık ----------
const L = norm([-0.45, 0.82, 0.42])
const H = norm([L[0], L[1], L[2] + 1])
function norm(v) { const l = Math.hypot(...v); return v.map((x) => x / l) }
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
function light(nc) { const d = Math.max(0, dot(nc, L)); const s = Math.pow(Math.max(0, dot(nc, H)), 28); return { i: 0.36 + 0.68 * d, s: 0.3 * s } }

const materials = {
  steel: [176, 186, 198],
  dark: [118, 127, 140],
  select: [34, 176, 206],
}
function shade(mat, nc) {
  const { i, s } = light(nc)
  const c = materials[mat].map((v) => Math.min(255, Math.round(v * i + 255 * s)))
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}
function tone(nc) { const { i } = light(nc); return i > 0.78 ? 't1' : i > 0.52 ? 't2' : 't3' } // çizim modu: üç ton

// ---------- Çizim ----------
function render(o) {
  const { proj, normal } = camera(o.yaw ?? 35, o.pitch ?? 28)
  const mode = o.mode ?? 'shaded' // shaded | line
  const id = o.id ?? 'p'
  const sel = o.selected ?? null
  const out = []
  const defs = []
  let clipN = 0
  const P = (x, y, z) => proj([x, y, z])
  const pathOf = (polys) => polys.map((poly) => 'M' + poly.map((p) => `${r1(p[0])} ${r1(p[1])}`).join('L') + 'Z').join('')
  const matOf = (s) => (sel && s.part === sel ? 'select' : s.material)
  const fillAttr = (s, nc) => (mode === 'shaded' ? `fill="${shade(matOf(s), nc)}"` : `class="${tone(nc)}${sel && s.part === sel ? ' sel' : ''}"`)
  const seam = mode === 'shaded' // komşu yüzler arasındaki kılcal boşluğu kapat
  const face = (s, polys, nc, extra = '') => {
    const f = fillAttr(s, nc)
    const stroke = seam ? ` stroke="${shade(matOf(s), nc)}" stroke-width=".6" stroke-linejoin="round"` : ''
    out.push(`<path d="${pathOf(polys)}" ${f}${stroke}${extra}/>`)
  }
  const edges = []
  const edgeStroke = mode === 'shaded' ? `stroke="${o.edgeColor ?? 'rgb(10 14 20 / .5)'}" stroke-width="${o.edgeWidth ?? 0.7}"` : `class="ed"`
  const edge = (a, b) => edges.push(`M${r1(a[0])} ${r1(a[1])}L${r1(b[0])} ${r1(b[1])}`)

  // Zemin ızgarası ve gölge
  if (o.grid) {
    const g = []
    for (let v = -180; v <= 180; v += 20) {
      const a = P(v, -180, 0), b = P(v, 180, 0), c = P(-180, v, 0), d = P(180, v, 0)
      g.push(`M${r1(a[0])} ${r1(a[1])}L${r1(b[0])} ${r1(b[1])}M${r1(c[0])} ${r1(c[1])}L${r1(d[0])} ${r1(d[1])}`)
    }
    out.push(`<path d="${g.join('')}" stroke="${o.gridColor ?? '#29323f'}" stroke-width="1" fill="none"/>`)
  }
  if (o.shadow) {
    const sh = roundRect(128, 128, 14).map(([x, y]) => P(x + 6, y - 6, 0))
    out.push(`<path d="${pathOf([sh])}" fill="rgb(0 0 0 / .28)"/>`)
  }

  // Nesneleri çizim sırasına koy: önce z0, sonra uzaklık (yakınlık küçük olan önce)
  const solids = model().sort((a, b) => a.z0 - b.z0 || P(a.center[0], a.center[1], a.z0)[2] - P(b.center[0], b.center[1], b.z0)[2])
  // Aynı z0'da ama farklı yükseklikte olanlar: gövde (z0=0) önce; cıvatalar (z0=14) omuzla aynı z0, uzaklığa göre.
  for (const s of solids) {
    const { outer, holes, z0, z1, chamfer } = s
    const zt = z1 - chamfer
    // 1) Dış yan yüzler (görünenler, uzaktan yakına)
    const sides = []
    const vis = []
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length]
      const n = norm([b[1] - a[1], -(b[0] - a[0]), 0])
      const nc = normal(n)
      vis.push(nc[2] > 0)
      if (nc[2] <= 0) continue
      const poly = [P(a[0], a[1], z0), P(b[0], b[1], z0), P(b[0], b[1], zt), P(a[0], a[1], zt)]
      sides.push({ poly, nc, d: (poly[0][2] + poly[1][2]) / 2 })
    }
    sides.sort((x, y) => x.d - y.d).forEach((f) => face(s, [f.poly], f.nc))
    // Pah: içe kayan halka
    let top = outer
    if (chamfer > 0) {
      const c = s.center
      top = outer.map(([x, y]) => { const dx = x - c[0], dy = y - c[1], l = Math.hypot(dx, dy); return [x - (dx / l) * chamfer, y - (dy / l) * chamfer] })
      const ch = []
      for (let i = 0; i < outer.length; i++) {
        const a = outer[i], b = outer[(i + 1) % outer.length], a2 = top[i], b2 = top[(i + 1) % outer.length]
        const e = [b[0] - a[0], b[1] - a[1], 0], u = [a2[0] - a[0], a2[1] - a[1], chamfer]
        const n = norm([e[1] * u[2] - e[2] * u[1], e[2] * u[0] - e[0] * u[2], e[0] * u[1] - e[1] * u[0]])
        const nn = n[2] < 0 ? n.map((v) => -v) : n
        const nc = normal(nn)
        if (nc[2] <= 0) continue
        const poly = [P(a[0], a[1], zt), P(b[0], b[1], zt), P(b2[0], b2[1], z1), P(a2[0], a2[1], z1)]
        ch.push({ poly, nc, d: (poly[0][2] + poly[1][2]) / 2 })
      }
      ch.sort((x, y) => x.d - y.d).forEach((f) => face(s, [f.poly], f.nc))
    }
    // 2) Üst yüz (deliklerle, evenodd)
    const allHoles = [...holes, ...s.blindHoles.map((h) => h.pts)]
    const topPolys = [top.map(([x, y]) => P(x, y, z1)), ...allHoles.map((h) => h.map(([x, y]) => P(x, y, z1)))]
    face(s, topPolys, normal([0, 0, 1]), ' fill-rule="evenodd"')
    // 3) Delik içleri, ağza kırpılmış
    const holeSets = [...holes.map((h) => ({ pts: h, floor: null })), ...s.blindHoles.map((h) => ({ pts: h.pts, floor: h.floor }))]
    for (const h of holeSets) {
      const cid = `${id}c${clipN++}`
      defs.push(`<clipPath id="${cid}"><path d="${pathOf([h.pts.map(([x, y]) => P(x, y, z1))])}"/></clipPath>`)
      const zb = h.floor ?? z0
      const g = []
      const save = out.length
      if (h.floor !== null) face(s, [h.pts.map(([x, y]) => P(x, y, zb))], normal([0, 0, 1]))
      else if (mode === 'shaded') out.push(`<path d="${pathOf([h.pts.map(([x, y]) => P(x, y, z1))])}" fill="${o.bg ?? '#1b222c'}"/>`)
      else out.push(`<path d="${pathOf([h.pts.map(([x, y]) => P(x, y, z1))])}" class="t0"/>`)
      const walls = []
      for (let i = 0; i < h.pts.length; i++) {
        const a = h.pts[i], b = h.pts[(i + 1) % h.pts.length]
        const n = norm([-(b[1] - a[1]), b[0] - a[0], 0])
        const nc = normal(n)
        if (nc[2] <= 0) continue
        const poly = [P(a[0], a[1], zb), P(b[0], b[1], zb), P(b[0], b[1], z1), P(a[0], a[1], z1)]
        walls.push({ poly, nc, d: (poly[0][2] + poly[1][2]) / 2 })
      }
      walls.sort((x, y) => x.d - y.d).forEach((f) => face(s, [f.poly], f.nc.map((v, k) => (k === 2 ? v : v * 0.55))))
      g.push(...out.splice(save))
      out.push(`<g clip-path="url(#${cid})">${g.join('')}</g>`)
      // ağız kenarı
      for (let i = 0; i < h.pts.length; i++) { const a = h.pts[i], b = h.pts[(i + 1) % h.pts.length]; edge(P(a[0], a[1], z1), P(b[0], b[1], z1)) }
    }
    // 4) Kenar çizgileri: üst dış hat, pah alt hattı, görünen alt hat, siluet ve keskin dikey kenarlar
    for (let i = 0; i < top.length; i++) { const a = top[i], b = top[(i + 1) % top.length]; edge(P(a[0], a[1], z1), P(b[0], b[1], z1)) }
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length]
      if (vis[i]) { edge(P(a[0], a[1], z0), P(b[0], b[1], z0)); if (chamfer > 0) edge(P(a[0], a[1], zt), P(b[0], b[1], zt)) }
      const prev = (i - 1 + outer.length) % outer.length
      const pa = outer[prev]
      const turn = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(a[1] - pa[1], a[0] - pa[0]))
      const sharp = Math.min(turn, TAU - turn) > rad(25)
      if (vis[i] !== vis[prev] || (sharp && (vis[i] || vis[prev]))) edge(P(a[0], a[1], z0), P(a[0], a[1], zt))
    }
    // Kenarlar katıdan hemen sonra: sonra çizilen katılar onları örter
    out.push(`<path d="${edges.splice(0).join('')}" fill="none" ${edgeStroke} stroke-linecap="round" stroke-linejoin="round"/>`)
  }

  // Görünüm kutusu
  const vb = o.viewBox ?? autoBox(P, o.pad ?? 16)
  const attrs = o.attrs ?? ''
  const svg = `<svg viewBox="${vb.join(' ')}" ${attrs} xmlns="http://www.w3.org/2000/svg">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${o.bgRect ? `<rect x="${vb[0]}" y="${vb[1]}" width="${vb[2]}" height="${vb[3]}" fill="${o.bg ?? '#1b222c'}"/>` : ''}${out.join('')}${o.overlay ? o.overlay(P) : ''}</svg>`
  return svg
}
function autoBox(P, pad) {
  let xs = [], ys = []
  for (const s of model()) for (const [x, y] of s.outer) for (const z of [s.z0, s.z1]) { const p = P(x, y, z); xs.push(p[0]); ys.push(p[1]) }
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad
  return [r1(x0), r1(y0), r1(Math.max(...xs) - x0 + pad), r1(Math.max(...ys) - y0 + pad)]
}

// ---------- Model: rulman yatağı montajı ----------
// Gövde: 120×120×14 plaka (R12 köşe, 4×Ø13 delik), Ø86 omuz, Ø70 göbek (3 mm pah), Ø40 kör yuva.
// Mil: Ø34, göbek üstünden 30 mm çıkar. Cıvata: M12 altıgen baş (19 anahtar ağzı), Ø22 pul.
function model() {
  const holeAt = [[44, 44], [-44, 44], [-44, -44], [44, -44]]
  const plate = solid({ part: 'housing', outer: roundRect(120, 120, 12), holes: holeAt.map(([x, y]) => circle(6.5, 20, x, y)), z0: 0, z1: 14 })
  const shoulder = solid({ part: 'housing', outer: circle(43, 64), z0: 14, z1: 20 })
  const boss = solid({ part: 'housing', outer: circle(35, 64), z0: 20, z1: 62, chamfer: 3, blindHoles: [{ pts: circle(20, 48), floor: 36 }] })
  const shaft = solid({ part: 'shaft', outer: circle(17, 48), z0: 62, z1: 92, chamfer: 1.5, material: 'steel' })
  const bolts = holeAt.flatMap(([x, y], i) => [
    solid({ part: `bolt${i}`, outer: circle(11, 24, x, y), z0: 14, z1: 15.6, material: 'dark' }),
    solid({ part: `bolt${i}`, outer: circle(10.97, 6, x, y, rad(15)), z0: 15.6, z1: 23.5, chamfer: 0.8, material: 'dark' }),
  ])
  return [plate, shoulder, boss, shaft, ...bolts]
}

// ---------- Hedefler ----------
const pin = (P, x, y, z, n, cls = 'pin') => { const [px, py] = P(x, y, z); return `<g class="${cls}"><circle cx="${r1(px)}" cy="${r1(py)}" r="9"/><text x="${r1(px)}" y="${r1(py) + 3.6}" text-anchor="middle">${n}</text></g>` }
// Ölçü aracı: iki cıvata başı arası (88 mm), uçlarda nokta, ortada etiket
const measure = (P) => {
  const a = P(-44, -44, 23.5), b = P(44, -44, 23.5)
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2
  return `<g class="ms"><path d="M${r1(a[0])} ${r1(a[1])}L${r1(b[0])} ${r1(b[1])}"/><circle cx="${r1(a[0])}" cy="${r1(a[1])}" r="1.8"/><circle cx="${r1(b[0])}" cy="${r1(b[1])}" r="1.8"/><rect x="${r1(mx - 17)}" y="${r1(my + 5)}" width="34" height="11" rx="2"/><text x="${r1(mx)}" y="${r1(my + 12.6)}" text-anchor="middle">88.00 mm</text></g>`
}
const targets = {
  // A: geniş görüntüleyici tuvali, mil seçili, iki yorum pini
  'a-hero': () => render({ id: 'ah', selected: 'shaft', grid: true, shadow: true, bgRect: true, viewBox: [-135, -140, 270, 180], attrs: 'class="part" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Bearing block assembly in the VizCad viewer, shaft selected, two comment pins"', overlay: (P) => pin(P, 44, -44, 23.5, 1) + pin(P, -30, 20, 62, 2) }),
  // A: telefon görüntüleyici (dar)
  'a-phone': () => render({ id: 'ap', grid: true, shadow: true, bgRect: true, viewBox: [-105, -150, 210, 230], attrs: 'class="part" role="img" aria-label="The same assembly on a phone"' }),
  // B: alıcının telefonundaki paylaşılan sayfa (seçimsiz)
  'b-phone': () => render({ id: 'bp', grid: true, shadow: true, bgRect: true, viewBox: [-100, -140, 200, 175], attrs: 'class="part" role="img" aria-label="Bearing block assembly as the recipient sees it"' }),
  // B: adım 3 için küçük görünüm, cıvata seçili
  'b-step': () => render({ id: 'bs', selected: 'bolt3', grid: true, bgRect: true, viewBox: [-110, -128, 220, 160], attrs: 'class="part" role="img" aria-label="One bolt selected in the parts list"', overlay: (P) => pin(P, 44, -44, 23.5, 1) }),
  // C: çizim modu (tonlu çizgi), tema değişkenleriyle
  'c-iso': () => render({ id: 'ci', mode: 'line', pad: 10, attrs: 'class="iso" role="img" aria-label="Line drawing of the bearing block assembly with a measurement of 88.00 mm between two bolts"', overlay: measure }),
  'c-iso-sel': () => render({ id: 'cs', mode: 'line', selected: 'shaft', pad: 10, attrs: 'class="iso" role="img" aria-label="The shaft highlighted in the assembly"' }),
}

if (require.main === module) {
  const dir = __dirname
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.html'))) {
    const file = path.join(dir, f)
    let html = fs.readFileSync(file, 'utf8')
    let n = 0
    html = html.replace(/<!--@part:([\w-]+)-->[\s\S]*?<!--\/@part:\1-->/g, (_, key) => { n++; if (!targets[key]) throw new Error(`unknown part ${key} in ${f}`); return `<!--@part:${key}-->${targets[key]()}<!--/@part:${key}-->` })
    fs.writeFileSync(file, html)
    console.log(`${f}: ${n} çizim`)
  }
}
module.exports = { render, targets }
