import { createFileRoute } from '@tanstack/react-router'
import { CmsPage, CmsPageFailed } from '#/components/marketing/CmsPage'
import { pageHeaders } from '#/components/marketing/pageHeaders'
import { cmsPageLoader, failedHead, marketingHead } from '#/components/marketing/pageData'
import { textLookup } from '#/i18n/marketing'

// Placeholder. The landing page is built last, from approved screens (docs/12 §8.1, Faz 6f). Its title, lead and SEO
// come from the CMS (6d); a closed locale renders the English texts with canonical `en` and no hreflang (§6.2).
export const Route = createFileRoute('/{-$locale}/')({
  loader: ({ params }) => cmsPageLoader('landing', params.locale ?? 'en'),
  staleTime: Infinity,
  headers: ({ loaderData }) => pageHeaders(loaderData),
  head: ({ loaderData }) => (loaderData?.ok === true ? marketingHead(loaderData.siteOrigin, loaderData.data) : failedHead('VizCad')),
  component: Home,
})

function Home() {
  const result = Route.useLoaderData()
  if (!result.ok) return <CmsPageFailed />
  const t = textLookup(result.data.texts)
  return (
    <CmsPage page={result.data}>
      <div className="flex min-h-[50dvh] max-w-[40rem] flex-col justify-center gap-4">
        <img src="/vizcad-logo-192.png" alt="" width={48} height={48} />
        <h1 className="font-heading text-3xl tracking-heading text-text sm:text-4xl">{t('landing.hero.title')}</h1>
        <p className="text-lg text-text-2">{t('landing.hero.lead')}</p>
        <p>
          <a href="/sign-up" className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 font-medium text-on-accent hover:bg-accent-hover">
            {t('shared.nav.startFree')}
          </a>
        </p>
      </div>
    </CmsPage>
  )
}
