import { useRouterState } from '@tanstack/react-router'
import type { Locale } from '#/i18n/locales'
import type { PostList } from '#/shared/blogTypes'
import { blogLocales, localeOfPath, paths } from '#/shared/marketingRoutes'
import { MarketingShell } from '#/components/marketing/MarketingShell'
import { BlogHeader, BlogMessage, Pagination, PostCardView } from '#/components/marketing/blog/BlogParts'
import { BLOG_DESCRIPTION, blogListAlternates } from '#/components/marketing/blog/head'

// Components shared by `/blog` and `/blog/page/$page` (the `-` prefix keeps this file out of the route tree).
// Their loader and head are in components/marketing/blog/list.ts.

export function BlogList({ result, locale }: { result: { ok: true; data: PostList } | { ok: false; status: number }; locale: Locale }) {
  if (!result.ok) {
    return (
      <MarketingShell>
        <BlogMessage locale={locale} title="Something broke" body="We could not load the blog. Try again in a moment." />
      </MarketingShell>
    )
  }
  const { cards, page, pages } = result.data
  return (
    <MarketingShell alternates={blogListAlternates(page, blogLocales)}>
      <BlogHeader title={page <= 1 ? 'Blog' : `Blog · page ${page}`} description={BLOG_DESCRIPTION}>
        <p>
          <a href={paths.rss(locale)} className="-mx-1 inline-flex min-h-11 items-center px-1 text-sm font-medium text-accent hover:underline">
            RSS feed
          </a>
        </p>
      </BlogHeader>
      {cards.length === 0 ? (
        <p className="mt-10 text-lg text-text-2">No posts yet.</p>
      ) : (
        <div className="mt-10 grid gap-x-8 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card, index) => (
            <PostCardView key={card.slug} post={card} locale={locale} priority={index === 0} />
          ))}
        </div>
      )}
      <Pagination locale={locale} page={page} pages={pages} />
    </MarketingShell>
  )
}

/** 404 inside the marketing frame; the locale comes from the URL (notFoundComponent has no loader data). */
export function BlogNotFound() {
  const locale = localeOfPath(useRouterState({ select: (state) => state.location.pathname }))
  return (
    <MarketingShell>
      <BlogMessage locale={locale} title="This page does not exist" body="It may have been moved or removed." />
    </MarketingShell>
  )
}
