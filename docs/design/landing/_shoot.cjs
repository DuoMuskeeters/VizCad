// Landing taslaklarının görüntüleri: 390 ve 1440, açık ve koyu, tam sayfa PNG (HTML'in yanına).
// Ayrıca 320 px'te yatay taşma ve 44 px altı dokunma hedefi denetimi.
// Kullanım: node docs/design/landing/_shoot.cjs [dosya-adı-öneki]
// playwright-core yolu PW ortam değişkeniyle değiştirilebilir.
const { chromium } = require(process.env.PW ?? '/Users/ferhat/jobspy-scraper/apply-agent/node_modules/playwright-core')
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

const dir = __dirname
const only = process.argv[2]
const pages = fs.readdirSync(dir).filter((f) => /^[a-c]-.*\.html$/.test(f) && (!only || f.startsWith(only)))
const sizes = [
  { tag: '390', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { tag: '1440', viewport: { width: 1440, height: 900 } },
]

;(async () => {
  const browser = await chromium.launch()
  let problems = 0
  for (const f of pages) {
    const url = pathToFileURL(path.join(dir, f)).href
    const base = f.replace(/\.html$/, '')
    for (const s of sizes) for (const scheme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: s.viewport, deviceScaleFactor: 1, isMobile: s.isMobile ?? false, hasTouch: s.hasTouch ?? false, colorScheme: scheme })
      const page = await ctx.newPage()
      await page.goto(url, { waitUntil: 'networkidle' })
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: path.join(dir, `${base}-${s.tag}-${scheme}.png`), fullPage: true })
      await ctx.close()
    }
    // 320 denetimi
    const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true })
    const page = await ctx.newPage()
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    const res = await page.evaluate(() => {
      const over = document.documentElement.scrollWidth - document.documentElement.clientWidth
      const wide = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 0.5 && !el.closest('[aria-hidden="true"] svg, svg') }).slice(0, 5).map((el) => `${el.tagName.toLowerCase()}.${el.className}`)
      const small = [...document.querySelectorAll("a, button, summary")].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || el.classList.contains("sr")) return false; if (el.closest('p, li p, td p') && el.tagName === 'A' && getComputedStyle(el).display === 'inline') return false; return r.height < 44 || r.width < 44 }).map((el) => `${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().width)}×${Math.round(el.getBoundingClientRect().height)}`)
      return { over, wide, small }
    })
    await ctx.close()
    const bad = res.over > 0 || res.small.length > 0
    if (bad) problems++
    console.log(`${f}: 320 taşma ${res.over}px${res.wide.length ? ` (${res.wide.join(', ')})` : ''}; küçük hedef ${res.small.length}${res.small.length ? `: ${res.small.join(' | ')}` : ''}`)
  }
  await browser.close()
  process.exitCode = problems ? 1 : 0
})()
