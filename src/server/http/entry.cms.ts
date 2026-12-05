import { Effect, Layer } from 'effect'
import type { AuthorPage, PostList, PostResult } from '#/shared/blogTypes'
import type { PublicPageResult } from '#/shared/pageTypes'
import { AppConfig } from '../services/AppConfig'
import { liveLayers } from '../services/live'
import type { LegalPageResult } from '#/shared/legalTypes'
import { blogImageResponse } from './blogImage'
import { authorPage, blogListPage, type PageResult, postPage } from './blogPages'
import { legacyAuthorResponse } from './legacyAuthor'
import { legalPage } from './legalPages'
import { marketingPage } from './marketingPages'
import { requestMeta } from './respond'
import { type SeoFile, seoFileResponse } from './seoFiles'

/**
 * Public CMS reads: marketing page data, SEO files, blog images. The admin API lives in entry.cmsAdmin.ts, so a public
 * cache miss never loads the admin programs or the markdown renderer.
 */

/** robots.txt, sitemaps, RSS and llms.txt (http/seoFiles.ts): config and D1 (robots reads no D1). */
export const handleSeoFile = (request: Request, env: Cloudflare.Env, file: SeoFile): Promise<Response> => {
  const live = liveLayers(env)
  return Effect.runPromise(seoFileResponse(file, Layer.mergeAll(live.config, live.db), requestMeta(request)))
}

/** What every marketing page's head needs from config: the site origin for canonical, hreflang and JSON-LD. */
export type SiteInfo = { readonly ok: true; readonly siteOrigin: string } | { readonly ok: false }

/**
 * Loaded by the `{-$locale}` layout's server function. A config failure is `{ ok: false }` (the page then renders without
 * canonical and opts out of the edge cache), logged by tag only.
 */
export const loadSiteInfo = (env: Cloudflare.Env): Promise<SiteInfo> =>
  Effect.runPromise(
    AppConfig.pipe(
      Effect.map(({ siteUrl }): SiteInfo => ({ ok: true, siteOrigin: siteUrl.origin })),
      Effect.provide(liveLayers(env).config),
      Effect.catch((error) => Effect.logError('site info failed').pipe(Effect.annotateLogs({ tag: error._tag }), Effect.as<SiteInfo>({ ok: false }))),
    ),
  )

export type { AuthorPage, PageResult, PostList, PostResult }

const publicLayer = (env: Cloudflare.Env) => {
  const live = liveLayers(env)
  return Layer.mergeAll(live.config, live.db)
}

/**
 * Blog list page `{ locale, page }` (http/blogPages.ts): config and D1 only. Inputs are the server functions' raw data,
 * decoded with Schema in blogPages.ts (invalid input is a 404).
 */
export const loadBlogList = (env: Cloudflare.Env, input: unknown): Promise<PageResult<PostList>> =>
  Effect.runPromise(blogListPage(input, publicLayer(env)))

/** One post `{ locale, slug }`, or a 301 to its current slug. */
export const loadPost = (env: Cloudflare.Env, input: unknown): Promise<PageResult<PostResult>> =>
  Effect.runPromise(postPage(input, publicLayer(env)))

export const loadAuthor = (env: Cloudflare.Env, input: unknown): Promise<PageResult<AuthorPage>> =>
  Effect.runPromise(authorPage(input, publicLayer(env)))

/** A CMS-driven marketing page `{ pageKey, locale }` (landing, pricing, FAQ): texts, SEO, live locales. */
export const loadMarketingPage = (env: Cloudflare.Env, input: unknown): Promise<PublicPageResult> =>
  Effect.runPromise(marketingPage(input, publicLayer(env)))

/** A legal page `{ kind, locale, version? }` (http/legalPages.ts): config and D1 only. */
export const loadLegal = (env: Cloudflare.Env, input: unknown): Promise<LegalPageResult> =>
  Effect.runPromise(legalPage(input, publicLayer(env)))

/** `/api/blog/image/*` (http/blogImage.ts): R2 only. */
export const handleBlogImage = (request: Request, env: Cloudflare.Env): Promise<Response> =>
  Effect.runPromise(blogImageResponse(request, liveLayers(env).storage, requestMeta(request)))

/** `/author/{userId}` (http/legacyAuthor.ts): D1 only. */
export const handleLegacyAuthor = (request: Request, env: Cloudflare.Env): Promise<Response> =>
  Effect.runPromise(legacyAuthorResponse(request, liveLayers(env).db, requestMeta(request)))
