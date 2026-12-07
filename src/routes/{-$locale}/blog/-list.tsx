import { useRouterState } from '@tanstack/react-router'
import type { Locale } from '#/i18n/locales'
import type { PostList } from '#/shared/blogTypes'
import { blogLocales, localeOfPath, paths } from '#/shared/marketingRoutes'
import { MarketingShell } from '#/components/marketing/MarketingShell'
import { BlogHeader, BlogMessage, Pagination, PostCardView } from '#/components/marketing/blog/BlogParts'
import { blogListAlternates } from '#/components/marketing/blog/head'
import { BLOG_TEXTS } from '#/components/marketing/blog/texts'
import { sharedLookup } from '#/i18n/marketingBase'

// Components shared by `/blog` and `/blog/page/$page` (the `-` prefix keeps this file out of the route tree).
// Their loader and head are in components/marketing/blog/list.ts.

export function BlogList({ result, locale }: { result: { ok: true; data: PostList } | { ok: false; status: number }; locale: Locale }) {
  const t = BLOG_TEXTS[locale]
  if (!result.ok) {
    return (
      <MarketingShell>
        <BlogMessage locale={locale} title={sharedLookup(undefined, locale)('shared.error.title')} body={t.listError} />
      </MarketingShell>
    )
  }
  const { cards, page, pages } = result.data
  return (
    <MarketingShell alternates={blogListAlternates(page, blogLocales)}>
      <BlogHeader title={page <= 1 ? t.blog : t.blogPage(page)} description={t.description}>
        <p>
          <a href={paths.rss(locale)} className="-mx-1 inline-flex min-h-11 items-center px-1 text-sm font-medium text-accent hover:underline">
            {t.rss}
          </a>
        </p>
      </BlogHeader>
      {cards.length === 0 ? (
        <p className="mt-10 text-lg text-text-2">{t.empty}</p>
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
  const t = sharedLookup(undefined, locale)
  return (
    <MarketingShell>
      <BlogMessage locale={locale} title={t('shared.notFound.title')} body={t('shared.notFound.body')} />
    </MarketingShell>
  )
}
