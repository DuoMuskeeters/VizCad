import { describe, expect, it } from 'vitest'
import { adminPaths, localeOfSearch, parseAdminPath } from './routes'

describe('admin splat routing', () => {
  it('maps paths to screens and refuses the rest', () => {
    expect(parseAdminPath('')).toEqual({ screen: 'home' })
    expect(parseAdminPath('cms/posts')).toEqual({ screen: 'posts' })
    expect(parseAdminPath('cms/posts/')).toEqual({ screen: 'posts' })
    expect(parseAdminPath('cms/posts/a%2Fb')).toEqual({ screen: 'post', postId: 'a/b' })
    expect(parseAdminPath('cms/preview/post/p1/tr')).toEqual({ screen: 'preview', postId: 'p1', locale: 'tr' })
    expect(parseAdminPath('cms/preview/post/p1/xx')).toEqual({ screen: 'missing' })
    expect(parseAdminPath('cms/posts/%E0%A4%A')).toEqual({ screen: 'missing' })
    expect(parseAdminPath('cms/posts/a/b')).toEqual({ screen: 'missing' })
    expect(parseAdminPath('users')).toEqual({ screen: 'missing' })
    expect(parseAdminPath('cms/authors')).toEqual({ screen: 'authors' })
    expect(parseAdminPath('cms/assets')).toEqual({ screen: 'assets' })
    expect(parseAdminPath('cms/cache')).toEqual({ screen: 'cache' })
    expect(parseAdminPath('cms/cache/x')).toEqual({ screen: 'missing' })
    expect(parseAdminPath('cms/messages')).toEqual({ screen: 'messages' })
    expect(parseAdminPath('cms/messages/x')).toEqual({ screen: 'missing' })
    expect(parseAdminPath('cms/legal')).toEqual({ screen: 'legal' })
    expect(parseAdminPath('cms/legal/d1')).toEqual({ screen: 'legalDraft', draftId: 'd1' })
    expect(parseAdminPath('cms/legal/d1/x')).toEqual({ screen: 'missing' })
    expect(parseAdminPath('cms/legal/%E0%A4%A')).toEqual({ screen: 'missing' })
  })

  it('builds the paths it parses', () => {
    expect(parseAdminPath(adminPaths.post('a b').slice('/admin/'.length))).toEqual({ screen: 'post', postId: 'a b' })
    expect(adminPaths.post('p', 'tr')).toBe('/admin/cms/posts/p?locale=tr')
    expect(adminPaths.post('p', 'en')).toBe('/admin/cms/posts/p')
    expect(parseAdminPath(adminPaths.legalDraft('a/b').slice('/admin/'.length))).toEqual({ screen: 'legalDraft', draftId: 'a/b' })
    expect(localeOfSearch('?locale=de')).toBe('de')
    expect(localeOfSearch('?locale=xx')).toBe('en')
  })
})
