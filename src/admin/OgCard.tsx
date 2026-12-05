import { useEffect, useState } from 'react'
import type { TranslationFields } from '#/shared/cmsTypes'
import { OG_SIZE, ogCardModel, type OgImageFit, ogImageFit } from './ogCardModel'
import { type AdminText, useAdminText } from './text'

const fitText = (text: AdminText, fit: OgImageFit, size: { width: number; height: number }) =>
  fit.kind === 'fits'
    ? text.editor.ogFits(size.width, size.height)
    : fit.kind === 'small'
      ? text.editor.ogSmall(size.width, size.height)
      : text.editor.ogCropped(size.width, size.height, fit.edges, fit.percent)

/**
 * The SEO tab's share card (docs/12 §6.1 Open Graph): how the post reads when its link is shared, built from the
 * editor's fields and the chosen image. The picture sits in a 1200 × 630 frame and is cropped from the centre, as the
 * networks do; under the card, whether the image fits that frame. Nothing is rendered on the server.
 */
export const OgCard = ({ form, ogUrl, coverUrl }: { form: TranslationFields; ogUrl: string | null; coverUrl: string | null }) => {
  const { text } = useAdminText()
  const card = ogCardModel(form, { og: ogUrl, cover: coverUrl })
  const host = typeof window === 'undefined' ? '' : window.location.host
  const [size, setSize] = useState<{ url: string; width: number; height: number } | null>(null)
  // A new image measures itself again on load.
  useEffect(() => setSize((s) => (s !== null && s.url === card.image ? s : null)), [card.image])
  const measured = size !== null && size.url === card.image ? size : null

  return (
    <figure className="grid gap-1.5">
      <figcaption className="text-sm font-medium text-text-2">{text.editor.socialPreview}</figcaption>
      <div className="overflow-hidden rounded-md border border-line bg-surface">
        <div className="relative aspect-[1200/630] w-full bg-hover">
          {card.image === null ? (
            <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-text-2">{text.editor.ogNoImage}</p>
          ) : (
            <img
              key={card.image}
              src={card.image}
              alt=""
              width={OG_SIZE.width}
              height={OG_SIZE.height}
              className="absolute inset-0 size-full object-cover object-center"
              onLoad={(e) => {
                // Keyed by the card's own (relative) URL: the browser's `currentSrc` is absolute and would never match.
                const img = e.currentTarget
                if (img.naturalWidth > 0) setSize({ url: card.image ?? '', width: img.naturalWidth, height: img.naturalHeight })
              }}
            />
          )}
        </div>
        <div className="grid gap-0.5 border-t border-line p-3">
          <p className="truncate text-xs uppercase tracking-wide text-text-3">{host}</p>
          <p className="line-clamp-2 font-medium text-text [overflow-wrap:anywhere]">{card.title}</p>
          {card.description === '' ? null : <p className="line-clamp-2 text-sm text-text-2 [overflow-wrap:anywhere]">{card.description}</p>}
        </div>
      </div>
      <p className="text-sm text-text-3">
        {text.editor.ogSource[card.imageSource]}
        {measured === null ? null : ` · ${fitText(text, ogImageFit(measured), measured)}`}
      </p>
    </figure>
  )
}
