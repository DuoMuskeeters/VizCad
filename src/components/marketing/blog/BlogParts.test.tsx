import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BlogMessage, Pagination } from './BlogParts'

describe('BlogMessage', () => {
  it('links to the blog of the locale, or to the en blog where the locale has none (never to the 404 itself)', () => {
    const href = (locale: 'en' | 'tr' | 'de') => /href="([^"]+)"/.exec(renderToStaticMarkup(<BlogMessage locale={locale} title="t" body="b" />))?.[1]
    expect(href('en')).toBe('/blog')
    expect(href('tr')).toBe('/blog')
    expect(href('de')).toBe('/blog')
  })
})

describe('blog texts follow the URL language (C-M5)', () => {
  it('a 404 under /tr links to the blog in Turkish; under / in English', () => {
    expect(renderToStaticMarkup(<BlogMessage locale="tr" title="t" body="b" />)).toContain('Bloga git')
    expect(renderToStaticMarkup(<BlogMessage locale="en" title="t" body="b" />)).toContain('Go to the blog')
  })

  it('names the pagination landmark and its links in the page language', () => {
    const tr = renderToStaticMarkup(<Pagination locale="tr" page={2} pages={3} />)
    expect(tr).toContain('aria-label="Sayfalar"')
    expect(tr).toContain('Sayfa 2 / 3')
    const en = renderToStaticMarkup(<Pagination locale="en" page={2} pages={3} />)
    expect(en).toContain('aria-label="Pages"')
    expect(en).toContain('Page 2 of 3')
  })
})
