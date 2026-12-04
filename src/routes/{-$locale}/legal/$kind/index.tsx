import { createFileRoute, notFound } from '@tanstack/react-router'
import { LegalArticle, LegalMessage } from '#/components/marketing/legal/LegalArticle'
import { legalFailedHead, legalHead } from '#/components/marketing/legal/head'
import { pageHeaders } from '#/components/marketing/pageHeaders'
import { isLegalKind } from '#/shared/legalTypes'
import { paths } from '#/shared/marketingRoutes'

/**
 * `/legal/{kind}` (docs/12 §8.2): the version in force, in the URL's locale or English until it is translated
 * (`kvkk` only in `tr`). SSR + edge cache; publishing a version purges the page (affectedUrls). 404 for an unknown
 * document or one never published.
 */
export const Route = createFileRoute('/{-$locale}/legal/$kind/')({
  loader: async ({ params }) => {
    const locale = params.locale ?? 'en'
    if (!isLegalKind(params.kind)) throw notFound()
    const { loadLegal } = await import('#/components/marketing/legal/data')
    const result = await loadLegal({ data: { kind: params.kind, locale } })
    if (!result.ok && result.status === 404) throw notFound()
    return result
  },
  staleTime: Infinity,
  headers: ({ loaderData }) => pageHeaders(loaderData),
  head: ({ loaderData, params }) =>
    loaderData?.ok === true ? legalHead(loaderData.siteOrigin, loaderData.data, paths.legal(loaderData.data.locale, loaderData.data.kind)) : legalFailedHead(params.locale ?? 'en'),
  notFoundComponent: () => <LegalMessage kind="not-found" />,
  component: LegalRoute,
})

function LegalRoute() {
  const result = Route.useLoaderData()
  return result.ok ? <LegalArticle doc={result.data} /> : <LegalMessage kind="error" />
}
