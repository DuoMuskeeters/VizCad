import { blogTitle } from '#/components/marketing/blog/head'
import type { TranslationFields } from '#/shared/cmsTypes'

/**
 * The post's share card as the public page will announce it (docs/12 §6.1 Open Graph; the `head()` of
 * `routes/{-$locale}/blog/$slug.tsx`): `og:title` is the meta title or the title with the blog suffix, `og:description`
 * the meta description or the excerpt, `og:image` the post's OG image or else its cover. Pure: built from the editor's
 * fields, nothing is rendered on the server.
 */

/** Social networks show `og:image` at 1.91:1 and crop the centre of anything else; 1200 × 630 is the size they ask for. */
export const OG_SIZE = { width: 1200, height: 630 } as const
/** Aspect ratios closer than this to 1.91:1 lose no more than a sliver when cropped. */
const RATIO_TOLERANCE = 0.03

export interface OgCardModel {
  readonly title: string
  readonly description: string
  readonly image: string | null
  readonly imageSource: 'og' | 'cover' | 'none'
}

export const ogCardModel = (form: Pick<TranslationFields, 'title' | 'excerpt' | 'metaTitle' | 'metaDescription'>, images: { readonly og: string | null; readonly cover: string | null }): OgCardModel => ({
  title: blogTitle(form.metaTitle?.trim() || form.title.trim()),
  description: form.metaDescription?.trim() || form.excerpt.trim(),
  image: images.og ?? images.cover,
  imageSource: images.og !== null ? 'og' : images.cover !== null ? 'cover' : 'none',
})

/**
 * How the image fits the card: `fits` (1.91:1 and at least 1200 × 630), `small` (blurry when enlarged), `cropped`
 * (another aspect ratio: `edges` says which sides lose part of the picture).
 */
export type OgImageFit =
  | { readonly kind: 'fits' }
  | { readonly kind: 'small' }
  | { readonly kind: 'cropped'; readonly edges: 'top-bottom' | 'sides'; readonly percent: number }

export const ogImageFit = (size: { readonly width: number; readonly height: number }): OgImageFit => {
  const target = OG_SIZE.width / OG_SIZE.height
  const ratio = size.width / size.height
  if (Math.abs(ratio - target) / target > RATIO_TOLERANCE) {
    // The share of the picture outside the 1.91:1 window, on the long axis.
    const percent = Math.round((ratio < target ? 1 - ratio / target : 1 - target / ratio) * 100)
    return { kind: 'cropped', edges: ratio < target ? 'top-bottom' : 'sides', percent }
  }
  return size.width < OG_SIZE.width || size.height < OG_SIZE.height ? { kind: 'small' } : { kind: 'fits' }
}
