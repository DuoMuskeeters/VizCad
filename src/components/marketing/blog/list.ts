import { notFound } from '@tanstack/react-router'
import type { Locale } from '#/i18n/locales'
import { blogLocales, paths } from '#/shared/marketingRoutes'
import { blog, breadcrumbList } from '#/shared/seo/jsonld'
import { BLOG_DESCRIPTION, BLOG_NAME, blogHead, blogListAlternates, blogTitle, organizationNode } from './head'

/**
 * Loader and head of `/blog` and `/blog/page/$page`. Apart from the list components on purpose: route `loader`/`head`
 * stay in the route's non-split part, so importing them from a component module would ship the components twice.
 */
export const listLoader = async (locale: Locale, page: number) => {
  const { loadBlogList } = await import('./data')
  const result = await loadBlogList({ data: { locale, page } })
  if (!result.ok && result.status === 404) throw notFound()
  return result
}

export const listHead = (result: Awaited<ReturnType<typeof listLoader>> | undefined, locale: Locale) => {
  if (result?.ok !== true) return { meta: [{ title: BLOG_NAME }] }
  const siteUrl = new URL(result.siteOrigin)
  const { page, cards } = result.data
  const url = (path: string) => `${siteUrl.origin}${path}`
  const blogUrl = url(paths.blogList(locale))
  return blogHead({
    siteUrl,
    locale,
    alternates: blogListAlternates(page, blogLocales),
    title: page <= 1 ? BLOG_NAME : blogTitle(`Page ${page}`),
    description: BLOG_DESCRIPTION,
    jsonLd: [
      organizationNode(siteUrl),
      blog({
        siteUrl,
        blogUrl,
        url: url(paths.blogList(locale, page)),
        name: BLOG_NAME,
        description: BLOG_DESCRIPTION,
        locale,
        posts: cards.map((card) => ({ url: url(paths.post(locale, card.slug)), headline: card.title })),
      }),
      breadcrumbList([
        { name: 'Home', url: url(paths.page(locale, 'landing')) },
        { name: 'Blog', url: blogUrl },
      ]),
    ],
  })
}
