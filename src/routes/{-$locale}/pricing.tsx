import { createFileRoute } from '@tanstack/react-router'
import { CmsHeader, CmsPage, CmsPageFailed } from '#/components/marketing/CmsPage'
import { pageHeaders } from '#/components/marketing/pageHeaders'
import { cmsPageLoader, failedHead, marketingHead, planBytes } from '#/components/marketing/pageData'
import { textLookup } from '#/i18n/marketing'
import { localizedPath, pagePaths } from '#/shared/marketingRoutes'

/**
 * `/pricing` (docs/12 §8.1): a skeleton until paid plans exist (Faz 8). It shows the free plan's limits from
 * Entitlements (never hard-coded) and no prices, so there is no `offers` in the JSON-LD. SSR + edge cache.
 */
export const Route = createFileRoute('/{-$locale}/pricing')({
  loader: ({ params }) => cmsPageLoader('pricing', params.locale ?? 'en'),
  staleTime: Infinity,
  headers: ({ loaderData }) => pageHeaders(loaderData),
  head: ({ loaderData }) => (loaderData?.ok === true ? marketingHead(loaderData.siteOrigin, loaderData.data) : failedHead('Pricing · VizCad')),
  component: Pricing,
})

function Pricing() {
  const result = Route.useLoaderData()
  if (!result.ok) return <CmsPageFailed />
  const page = result.data
  const t = textLookup(page.texts)
  const locale = page.contentLocale
  const number = (value: number) => new Intl.NumberFormat(locale).format(value)
  const plan = page.plan
  const limits =
    plan === undefined
      ? []
      : [
          t('pricing.free.storage', { storage: planBytes(plan.storageBytes, locale) }),
          t('pricing.free.fileSize', { size: planBytes(plan.maxFileBytes, locale) }),
          ...(plan.seats === null ? [] : [t('pricing.free.seats', { count: number(plan.seats) })]),
          ...(plan.guests === null ? [] : [t('pricing.free.guests', { count: number(plan.guests) })]),
          t('pricing.free.trash', { days: number(plan.trashRetentionDays) }),
        ]
  const contactHref = localizedPath(page.livePages.contact.includes(page.locale) ? page.locale : 'en', pagePaths.contact)
  return (
    <CmsPage page={page}>
      <CmsHeader title={t('pricing.title')} lead={t('pricing.lead')} />
      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <section aria-labelledby="plan-free" className="flex flex-col gap-5 rounded-lg border border-line p-5 sm:p-6">
          <h2 id="plan-free" className="font-heading text-xl tracking-heading text-text">
            {t('pricing.free.name')}
          </h2>
          <ul className="flex flex-col gap-3 text-text-2">
            {limits.map((line) => (
              <li key={line} className="border-l-2 border-accent pl-3">
                {line}
              </li>
            ))}
          </ul>
          <p className="mt-auto">
            <a href="/sign-up" className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-accent px-4 font-medium text-on-accent hover:bg-accent-hover sm:w-auto">
              {t('pricing.free.cta')}
            </a>
          </p>
        </section>
        <section aria-labelledby="plan-contact" className="flex flex-col gap-3 rounded-lg border border-line p-5 sm:p-6">
          <h2 id="plan-contact" className="font-heading text-xl tracking-heading text-text">
            {t('pricing.contact.title')}
          </h2>
          <p className="text-text-2">{t('pricing.contact.body')}</p>
          <p className="mt-auto">
            <a href={contactHref} className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-line px-4 font-medium text-text hover:bg-hover sm:w-auto">
              {t('pricing.contact.cta')}
            </a>
          </p>
        </section>
      </div>
    </CmsPage>
  )
}
