import { createFileRoute } from '@tanstack/react-router'
import { CmsPageFailed } from '#/components/marketing/CmsPage'
import { ContactPage } from '#/components/marketing/contact/ContactPage'
import { pageHeaders } from '#/components/marketing/pageHeaders'
import { cmsPageLoader, failedHead, marketingHead } from '#/components/marketing/pageData'

/**
 * `/contact` (docs/12 §8.1): SSR + edge cache like every marketing page; the HTML never depends on the visitor. Texts,
 * title, description and OG image from the CMS; canonical and hreflang from `page_seo.live` (a closed locale renders
 * English with canonical `en` and no hreflang, §6.2).
 */
export const Route = createFileRoute('/{-$locale}/contact/')({
  loader: ({ params }) => cmsPageLoader('contact', params.locale ?? 'en'),
  staleTime: Infinity,
  headers: ({ loaderData }) => pageHeaders(loaderData),
  head: ({ loaderData }) => (loaderData?.ok === true ? marketingHead(loaderData.siteOrigin, loaderData.data) : failedHead('Contact · VizCad')),
  component: Contact,
})

function Contact() {
  const result = Route.useLoaderData()
  return result.ok ? <ContactPage page={result.data} /> : <CmsPageFailed />
}
