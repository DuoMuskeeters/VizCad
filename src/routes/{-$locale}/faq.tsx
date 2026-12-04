import { createFileRoute } from '@tanstack/react-router'
import { CmsHeader, CmsPage, CmsPageFailed } from '#/components/marketing/CmsPage'
import { pageHeaders } from '#/components/marketing/pageHeaders'
import { cmsPageLoader, failedHead, marketingHead, visibleFaq } from '#/components/marketing/pageData'
import { textLookup } from '#/i18n/marketing'
import { formatText } from '#/i18n/marketingBase'
import { localizedPath, pagePaths } from '#/shared/marketingRoutes'
import { faqPage } from '#/shared/seo/jsonld'

/**
 * `/faq` (docs/12 §8.1): questions and answers from the CMS, plain text. The `FAQPage` JSON-LD lists exactly the items
 * on the page; an item whose question is emptied in the CMS is hidden from both. SSR + edge cache.
 */
export const Route = createFileRoute('/{-$locale}/faq')({
  loader: ({ params }) => cmsPageLoader('faq', params.locale ?? 'en'),
  staleTime: Infinity,
  headers: ({ loaderData }) => pageHeaders(loaderData),
  head: ({ loaderData }) => {
    if (loaderData?.ok !== true) return failedHead('FAQ · VizCad')
    const page = loaderData.data
    // The server resolves every key of the page, so the head needs no registry defaults (entry chunk stays small).
    const items = visibleFaq((key) => formatText(page.texts[key] ?? ''))
    // The canonical URL: the page itself when live in its locale, else the English page.
    const url = `${loaderData.siteOrigin}${localizedPath(page.contentLocale, pagePaths.faq)}`
    return marketingHead(loaderData.siteOrigin, page, [faqPage({ url, locale: page.contentLocale, items })])
  },
  component: Faq,
})

function Faq() {
  const result = Route.useLoaderData()
  if (!result.ok) return <CmsPageFailed />
  const t = textLookup(result.data.texts)
  const items = visibleFaq(t)
  return (
    <CmsPage page={result.data}>
      <CmsHeader title={t('faq.title')} />
      <div className="mt-10 flex max-w-[40rem] flex-col divide-y divide-line border-y border-line">
        {items.map((item) => (
          <section key={item.id} aria-labelledby={`faq-${item.id}`} className="flex flex-col gap-2 py-6">
            <h2 id={`faq-${item.id}`} className="font-heading text-lg tracking-heading text-text">
              {item.question}
            </h2>
            <p className="whitespace-pre-line text-text-2">{item.answer}</p>
          </section>
        ))}
      </div>
    </CmsPage>
  )
}
