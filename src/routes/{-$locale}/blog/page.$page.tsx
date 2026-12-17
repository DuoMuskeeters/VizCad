import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { pageHeaders } from '#/components/marketing/pageHeaders'
import { BLOG_PAGE_MAX, paths } from '#/shared/marketingRoutes'
import { listHead, listLoader } from '#/components/marketing/blog/list'
import { BlogList, BlogNotFound } from './-list'

/**
 * `/blog/page/$page`. Only `[1-9][0-9]*` matches (the marketing cache space, marketingRoutes.ts); `/blog/page/1` is a
 * 301 to `/blog` (one URL per page); a page past the end, or past `BLOG_PAGE_MAX` (no D1 read), is 404. Paginated
 * lists are not in the sitemap (§6.4).
 */
export const Route = createFileRoute('/{-$locale}/blog/page/$page')({
  params: {
    parse: (raw) => (/^[1-9][0-9]*$/.test(raw.page) ? { page: Number(raw.page) } : false),
    stringify: (params) => ({ page: String(params.page) }),
  },
  loader: ({ params }) => {
    const locale = params.locale ?? 'en'
    if (params.page > BLOG_PAGE_MAX) throw notFound()
    if (params.page === 1) throw redirect({ href: paths.blogList(locale), statusCode: 301 })
    return listLoader(locale, params.page)
  },
  staleTime: Infinity,
  headers: ({ loaderData }) => pageHeaders(loaderData),
  head: ({ loaderData, params }) => listHead(loaderData, params.locale ?? 'en'),
  notFoundComponent: BlogNotFound,
  component: function BlogListPage() {
    return <BlogList result={Route.useLoaderData()} locale={Route.useParams().locale ?? 'en'} />
  },
})
