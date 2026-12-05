import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { LegalArticle, LegalMessage } from '#/components/marketing/legal/LegalArticle'
import { legalFailedHead, legalHead } from '#/components/marketing/legal/head'
import { pageHeaders } from '#/components/marketing/pageHeaders'
import { isLegalKind } from '#/shared/legalTypes'
import { paths } from '#/shared/marketingRoutes'

/** Same limit as the server's Schema (http/legalPages.ts): a larger number is 404 without a call. */
const VERSION_MAX = 10_000

/**
 * `/legal/{kind}/v/{n}` (docs/12 §8.2): one published version exactly as it was, in the URL's locale only (no English
 * fallback), `noindex`. The current version's own number redirects to the main page (it is not an archive). Publishing
 * purges every `/v/{n}` of the document (their version history changes).
 */
export const Route = createFileRoute('/{-$locale}/legal/$kind/v/$version')({
  loader: async ({ params }) => {
    const locale = params.locale ?? 'en'
    const version = /^[1-9][0-9]{0,4}$/.test(params.version) ? Number(params.version) : 0
    if (!isLegalKind(params.kind) || version < 1 || version > VERSION_MAX) throw notFound()
    const { loadLegal } = await import('#/components/marketing/legal/data')
    const result = await loadLegal({ data: { kind: params.kind, locale, version } })
    if (!result.ok && result.status === 404) throw notFound()
    if (result.ok && result.data.versions[0]?.version === result.data.version) throw redirect({ href: paths.legal(locale, params.kind), statusCode: 301 })
    return result
  },
  staleTime: Infinity,
  headers: ({ loaderData }) => pageHeaders(loaderData),
  head: ({ loaderData, params }) =>
    loaderData?.ok === true
      ? legalHead(loaderData.siteOrigin, loaderData.data, `${paths.legal(loaderData.data.locale, loaderData.data.kind)}/v/${loaderData.data.version}`)
      : legalFailedHead(params.locale ?? 'en'),
  notFoundComponent: () => <LegalMessage kind="not-found" />,
  component: LegalVersionRoute,
})

function LegalVersionRoute() {
  const result = Route.useLoaderData()
  return result.ok ? <LegalArticle doc={result.data} /> : <LegalMessage kind="error" />
}
