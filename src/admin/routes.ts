import { LOCALES, type Locale } from '#/i18n/locales'
import { textGroups, type TextGroup } from '#/i18n/marketing'
import { SEO_PAGES, type SeoPage } from '#/shared/cmsTypes'

/** Screens inside the `/admin/$` splat route. */
export type AdminRoute =
  | { readonly screen: 'posts' }
  | { readonly screen: 'authors' }
  | { readonly screen: 'assets' }
  | { readonly screen: 'cache' }
  | { readonly screen: 'pages' }
  | { readonly screen: 'page'; readonly pageKey: SeoPage }
  | { readonly screen: 'texts' }
  | { readonly screen: 'settings' }
  | { readonly screen: 'messages' }
  | { readonly screen: 'legal' }
  | { readonly screen: 'legalDraft'; readonly draftId: string }
  | { readonly screen: 'post'; readonly postId: string }
  | { readonly screen: 'preview'; readonly postId: string; readonly locale: Locale }
  | { readonly screen: 'home' }
  | { readonly screen: 'missing' }

const isLocale = (value: string | undefined): value is Locale => value !== undefined && (LOCALES as ReadonlyArray<string>).includes(value)

const decode = (part: string) => {
  try {
    return decodeURIComponent(part)
  } catch {
    return null
  }
}

/** The screen for the splat (`cms/posts/abc`). Unknown paths are `missing` (the 404 screen). */
export const parseAdminPath = (splat: string): AdminRoute => {
  const parts = splat.split('/').filter((p) => p !== '')
  if (parts.length === 0) return { screen: 'home' }
  if (parts[0] !== 'cms') return { screen: 'missing' }
  const [, section, ...rest] = parts
  if (section === 'posts' && rest.length === 0) return { screen: 'posts' }
  if ((section === 'authors' || section === 'assets' || section === 'cache' || section === 'messages' || section === 'pages' || section === 'texts' || section === 'settings' || section === 'legal') && rest.length === 0)
    return { screen: section }
  if (section === 'pages' && rest.length === 1) {
    const pageKey = rest[0] ?? ''
    return (SEO_PAGES as ReadonlyArray<string>).includes(pageKey) ? { screen: 'page', pageKey: pageKey as SeoPage } : { screen: 'missing' }
  }
  if (section === 'legal' && rest.length === 1) {
    const draftId = decode(rest[0] ?? '')
    return draftId === null || draftId === '' ? { screen: 'missing' } : { screen: 'legalDraft', draftId }
  }
  if (section === 'posts' && rest.length === 1) {
    const postId = decode(rest[0] ?? '')
    return postId === null || postId === '' ? { screen: 'missing' } : { screen: 'post', postId }
  }
  if (section === 'preview' && rest[0] === 'post' && rest.length === 3 && isLocale(rest[2])) {
    const postId = decode(rest[1] ?? '')
    return postId === null || postId === '' ? { screen: 'missing' } : { screen: 'preview', postId, locale: rest[2] }
  }
  return { screen: 'missing' }
}

export const adminPaths = {
  posts: () => '/admin/cms/posts',
  authors: () => '/admin/cms/authors',
  assets: () => '/admin/cms/assets',
  cache: () => '/admin/cms/cache',
  pages: () => '/admin/cms/pages',
  page: (pageKey: SeoPage, locale?: Locale) => `/admin/cms/pages/${pageKey}${locale === undefined || locale === 'en' ? '' : `?locale=${locale}`}`,
  texts: (search: Partial<TextsSearch> = {}) => {
    const query = new URLSearchParams()
    if (search.group !== undefined && search.group !== 'shared') query.set('page', search.group)
    if (search.locale !== undefined && search.locale !== 'en') query.set('locale', search.locale)
    if (search.missingOnly === true) query.set('missing', '1')
    const qs = query.toString()
    return `/admin/cms/texts${qs === '' ? '' : `?${qs}`}`
  },
  settings: () => '/admin/cms/settings',
  messages: () => '/admin/cms/messages',
  legal: () => '/admin/cms/legal',
  legalDraft: (draftId: string) => `/admin/cms/legal/${encodeURIComponent(draftId)}`,
  post: (postId: string, locale?: Locale) => `/admin/cms/posts/${encodeURIComponent(postId)}${locale === undefined || locale === 'en' ? '' : `?locale=${locale}`}`,
  preview: (postId: string, locale: Locale) => `/admin/cms/preview/post/${encodeURIComponent(postId)}/${locale}`,
}

/** `?locale=` of the editor URL (default `en`). */
export const localeOfSearch = (search: string): Locale => {
  const value = new URLSearchParams(search).get('locale') ?? undefined
  return isLocale(value) ? value : 'en'
}

/** The site texts screen's URL state (`/admin/cms/texts?page=landing&locale=tr&missing=1`, docs/12 §9). */
export interface TextsSearch {
  readonly group: TextGroup
  readonly locale: Locale
  readonly missingOnly: boolean
}

export const textsSearchOf = (search: string): TextsSearch => {
  const params = new URLSearchParams(search)
  const group = params.get('page') ?? ''
  return {
    group: (textGroups as ReadonlyArray<string>).includes(group) ? (group as TextGroup) : 'shared',
    locale: localeOfSearch(search),
    missingOnly: params.get('missing') === '1',
  }
}
