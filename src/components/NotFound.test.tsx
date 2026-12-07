import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NotFound } from './NotFound'

const page = (pathname: string) => {
  const html = renderToStaticMarkup(<NotFound pathname={pathname} />)
  return { html, title: /<h2[^>]*>([^<]+)<\/h2>/.exec(html)?.[1], home: /href="([^"]+)"/.exec(html)?.[1] }
}

describe('root 404 (C-M4): the URL decides the language', () => {
  it('is English on an English path, with no Turkish text', () => {
    const { html, title, home } = page('/pricing/xyz')
    expect(title).toBe('This page does not exist')
    expect(home).toBe('/')
    expect(html).not.toMatch(/[ğışçöüİĞŞÇÖÜ]/)
  })

  it.each([
    ['/tr/yok', 'Bu sayfa yok', '/tr'],
    ['/de/nichts', 'Diese Seite gibt es nicht', '/de'],
    ['/es/nada', 'Esta página no existe', '/es'],
    ['/fr/rien', 'Cette page n’existe pas', '/fr'],
  ])('%s is in its locale and links to that locale’s home', (pathname, expected, href) => {
    const { title, home } = page(pathname)
    expect(title).toBe(expected)
    expect(home).toBe(href)
  })
})
