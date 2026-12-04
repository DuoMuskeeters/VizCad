import { createFileRoute } from '@tanstack/react-router'
import { ContactPage } from '#/components/marketing/contact/ContactPage'
import { contactTexts } from '#/components/marketing/contact/texts'
import { pageHeaders } from '#/components/marketing/pageHeaders'
import { buildHead, sameAlternates } from '#/shared/seo/head'

/**
 * `/contact` (docs/12 §8.1): SSR + edge cache like every marketing page; the HTML never depends on the visitor. Live
 * (indexable) in `en` only until `page_seo` and `setPageLive` arrive (6d texts); other locales render their in-code
 * translation with canonical `en` and no hreflang (§6.2).
 */
export const Route = createFileRoute('/{-$locale}/contact/')({
  loader: async () => (await import('#/components/marketing/siteInfo')).loadSite(),
  staleTime: Infinity,
  headers: ({ loaderData }) => pageHeaders(loaderData),
  head: ({ loaderData: site, params }) => {
    const locale = params.locale ?? 'en'
    const texts = contactTexts(locale)
    if (site?.ok !== true) return { meta: [{ title: texts.metaTitle }, { name: 'description', content: texts.metaDescription }] }
    const head = buildHead({
      siteUrl: new URL(site.siteOrigin),
      locale,
      alternates: sameAlternates('/contact', []),
      title: texts.metaTitle,
      description: texts.metaDescription,
      siteName: 'VizCad',
    })
    return { meta: [...head.meta], links: [...head.links], scripts: [...head.scripts] }
  },
  component: () => <ContactPage locale={Route.useParams().locale ?? 'en'} />,
})
