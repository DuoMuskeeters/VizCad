import { describe, expect, it } from 'vitest'
import { ogCardModel, ogImageFit } from './ogCardModel'

const fields = { title: 'Measuring parts', excerpt: 'How to measure.', metaTitle: null, metaDescription: null }

describe('ogCardModel', () => {
  it('reads like the public head: meta title or title with the blog suffix, meta description or excerpt', () => {
    expect(ogCardModel(fields, { og: null, cover: null })).toEqual({ title: 'Measuring parts · VizCad Blog', description: 'How to measure.', image: null, imageSource: 'none' })
    const meta = ogCardModel({ ...fields, metaTitle: 'Measure in the browser', metaDescription: 'Short.' }, { og: null, cover: '/c.webp' })
    expect([meta.title, meta.description, meta.image, meta.imageSource]).toEqual(['Measure in the browser · VizCad Blog', 'Short.', '/c.webp', 'cover'])
    // Blank meta fields fall back like empty ones; a title that names the blog gets no second suffix.
    expect(ogCardModel({ ...fields, metaTitle: '  ', title: 'VizCad Blog' }, { og: null, cover: null }).title).toBe('VizCad Blog')
  })

  it('the OG image wins over the cover', () => {
    expect(ogCardModel(fields, { og: '/og.webp', cover: '/c.webp' })).toMatchObject({ image: '/og.webp', imageSource: 'og' })
  })
})

describe('ogImageFit', () => {
  it('1200 × 630 and larger at 1.91:1 fit; smaller ones are enlarged (blurry)', () => {
    expect(ogImageFit({ width: 1200, height: 630 })).toEqual({ kind: 'fits' })
    expect(ogImageFit({ width: 2400, height: 1260 })).toEqual({ kind: 'fits' })
    expect(ogImageFit({ width: 1600, height: 840 })).toEqual({ kind: 'fits' })
    expect(ogImageFit({ width: 800, height: 420 })).toEqual({ kind: 'small' })
  })

  it('another ratio is cropped from the centre: taller images lose top and bottom, wider ones the sides', () => {
    expect(ogImageFit({ width: 1600, height: 900 })).toEqual({ kind: 'cropped', edges: 'top-bottom', percent: 7 })
    expect(ogImageFit({ width: 1200, height: 1200 })).toEqual({ kind: 'cropped', edges: 'top-bottom', percent: 48 })
    expect(ogImageFit({ width: 3000, height: 1000 })).toEqual({ kind: 'cropped', edges: 'sides', percent: 37 })
  })
})
