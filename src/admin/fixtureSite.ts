/**
 * The site texts, pages and settings part of the admin fixture (fixture.ts): an in-memory stand-in for the 6d
 * `/api/cms` operations. It imitates the answers the screens need (drafts, publish, missing keys, field errors), not
 * every server rule (programs/cms/siteTexts.ts, pages.ts and settings.ts have those). Dev and tests only.
 */
import { LOCALES, type Locale } from '#/i18n/locales'
import { codeText, isMarketingKey, keysOfGroup, marketingKeys, missingKeys, placeholdersOf, resolveText, samePlaceholders, textDef, type TextGroup } from '#/i18n/marketing'
import { type AdminPage, type AdminTextRow, PAGE_SEO_LIMITS, type PageSeoFields, SEO_PAGES, type SeoPage, type SiteSettings } from '#/shared/cmsTypes'
import { pagePaths } from '#/shared/marketingRoutes'

const T = 1_795_514_400

interface TextRow {
  value: string | null
  draft: string | null
  publishedAt: number | null
}

interface SeoRow {
  seo: PageSeoFields
  draft: PageSeoFields
  live: boolean
  publishedAt: number | null
}

const noSeo: PageSeoFields = { title: null, description: null, ogAssetId: null }

export const siteFixture = (seeded: boolean, purgeConfigured: boolean) => {
  const texts = new Map<string, TextRow>()
  const seo = new Map<string, SeoRow>()
  let settings: SiteSettings = { legalName: null, sameAs: [], logoAssetId: null, contactRecipient: null, defaultOg: {}, legalController: null }
  if (seeded) {
    texts.set('landing.hero.title|tr', { value: 'CAD dosyalarını tarayıcıda aç ve paylaş', draft: null, publishedAt: T - 5 * 86_400 })
    texts.set('landing.hero.title|en', { value: 'Open and share 3D CAD files in the browser', draft: null, publishedAt: T - 86_400 })
    texts.set('landing.hero.lead|de', { value: null, draft: 'CAD-Dateien im Browser öffnen, teilen und prüfen.', publishedAt: null })
    seo.set('landing|tr', { seo: noSeo, draft: noSeo, live: true, publishedAt: T - 5 * 86_400 })
    seo.set('pricing|en', { seo: noSeo, draft: { ...noSeo, title: 'VizCad pricing' }, live: true, publishedAt: null })
    settings = { ...settings, legalName: 'VizCad', sameAs: ['https://www.linkedin.com/company/vizcad'] }
  }
  const id = (key: string, locale: Locale) => `${key}|${locale}`
  const published = (locale: Locale) => (key: string) => texts.get(id(key, locale))?.value

  const listSiteTexts = (locale: Locale, group: TextGroup | undefined) => ({
    locale,
    rows: (group === undefined ? marketingKeys : keysOfGroup(group)).map((key): AdminTextRow => {
      const def = textDef(key)
      const own = texts.get(id(key, locale))
      const en = texts.get(id(key, 'en'))
      const code = codeText(key, locale) ?? null
      const live = own?.value ?? null
      return {
        key,
        group: def.group,
        max: def.max,
        required: def.required !== false,
        hideable: def.hideable === true,
        placeholders: placeholdersOf(def.en),
        english: resolveText(key, 'en', { en: en?.value ?? null }),
        code: locale === 'en' ? def.en : code,
        live,
        draft: own?.draft ?? null,
        publishedAt: own?.publishedAt ?? null,
        stale: locale !== 'en' && live !== null && (en?.publishedAt ?? 0) > (own?.publishedAt ?? 0),
        missing: locale !== 'en' && def.required !== false && live === null && code === null,
      }
    }),
  })

  const page = (pageKey: SeoPage): AdminPage => {
    const meta = (field: 'title' | 'description') => {
      const key = `${pageKey}.meta.${field}`
      return isMarketingKey(key) ? textDef(key).en : null
    }
    return {
      pageKey,
      path: pagePaths[pageKey],
      locales: Object.fromEntries(
        LOCALES.map((locale) => {
          const row = seo.get(id(pageKey, locale))
          const groupKeys = new Set<string>(keysOfGroup(pageKey))
          return [
            locale,
            {
              live: locale === 'en' || row?.live === true,
              missing: missingKeys(pageKey, locale, published(locale)),
              seo: row?.seo ?? noSeo,
              draft: row?.draft ?? noSeo,
              publishedAt: row?.publishedAt ?? null,
              textDrafts: [...texts].filter(([k, r]) => k.endsWith(`|${locale}`) && r.draft !== null && groupKeys.has(k.split('|')[0] ?? '')).length,
            },
          ]
        }),
      ) as AdminPage['locales'],
      defaults: { title: meta('title'), description: meta('description') },
    }
  }

  /** The answer for a 6d operation, or null when the operation is not one of them. */
  return (operation: string, body: Record<string, unknown>, ok: (data: unknown) => Response, fail: (status: number, error: string, extra?: Record<string, unknown>) => Response): Response | null => {
    const locale = body['locale'] as Locale
    const offline = () => fail(502, 'CacheError')
    switch (operation) {
      case 'listSiteTexts':
        return ok(listSiteTexts(locale, body['group'] as TextGroup | undefined))
      case 'saveTextDrafts': {
        const drafts = body['drafts'] as Array<{ key: string; locale: Locale; value: string | null }>
        for (const d of drafts) {
          if (!isMarketingKey(d.key)) return fail(422, 'UnknownTextKey', { field: d.key })
          if (d.value !== null && d.value.length > textDef(d.key).max) return fail(422, 'TextTooLong', { field: d.key, max: textDef(d.key).max })
          if (d.value !== null && d.value !== '' && !samePlaceholders(d.key, d.value)) return fail(422, 'PlaceholderMismatch', { field: d.key })
        }
        for (const d of drafts) {
          const row = texts.get(id(d.key, d.locale)) ?? { value: null, draft: null, publishedAt: null }
          texts.set(id(d.key, d.locale), { ...row, draft: d.value })
        }
        return ok({ saved: drafts.length })
      }
      case 'publishTexts':
      case 'discardTextDrafts': {
        const keys = keysOfGroup(body['group'] as TextGroup)
        let count = 0
        for (const key of keys) {
          const row = texts.get(id(key, locale))
          if (row?.draft === undefined || row.draft === null) continue
          count += 1
          if (operation === 'discardTextDrafts') texts.set(id(key, locale), { ...row, draft: null })
          else if (row.draft === '' && textDef(key).hideable !== true) texts.delete(id(key, locale))
          else texts.set(id(key, locale), { value: row.draft, draft: null, publishedAt: T })
        }
        if (operation === 'discardTextDrafts') return ok({ discarded: true })
        if (count > 0 && !purgeConfigured) return offline()
        const host = body['group'] === 'shared'
        return ok({ published: count, purgeTargets: host ? 0 : 1, host, purge: count === 0 ? null : { done: 1, failed: 0, dropped: 0, queued: 0, calls: 1 } })
      }
      case 'listPages':
        return ok({ pages: SEO_PAGES.map(page), images: {} })
      case 'savePageSeoDraft': {
        const pageKey = body['pageKey'] as SeoPage
        const title = (body['title'] as string | null)?.trim() || null
        const description = (body['description'] as string | null)?.trim() || null
        if ((title?.length ?? 0) > PAGE_SEO_LIMITS.title) return fail(422, 'TextTooLong', { field: 'title', max: PAGE_SEO_LIMITS.title })
        if ((description?.length ?? 0) > PAGE_SEO_LIMITS.description) return fail(422, 'TextTooLong', { field: 'description', max: PAGE_SEO_LIMITS.description })
        const row = seo.get(id(pageKey, locale)) ?? { seo: noSeo, draft: noSeo, live: false, publishedAt: null }
        seo.set(id(pageKey, locale), { ...row, draft: { title, description, ogAssetId: (body['ogAssetId'] as string | null) ?? null } })
        return ok({ saved: true })
      }
      case 'publishPageSeo': {
        const row = seo.get(id(body['pageKey'] as string, locale))
        if (row === undefined) return ok({ purgeTargets: 0, purge: null })
        if (!purgeConfigured) return offline()
        seo.set(id(body['pageKey'] as string, locale), { ...row, seo: row.draft, publishedAt: T })
        return ok({ purgeTargets: 1, purge: { done: 1, failed: 0, dropped: 0, queued: 0, calls: 1 } })
      }
      case 'setPageLive': {
        const pageKey = body['pageKey'] as SeoPage
        if (body['live'] === true) {
          const missing = missingKeys(pageKey, locale, published(locale))
          if (missing.length > 0) return fail(422, 'TranslationIncomplete', { fields: missing })
        }
        if (!purgeConfigured) return offline()
        const row = seo.get(id(pageKey, locale)) ?? { seo: noSeo, draft: noSeo, live: false, publishedAt: null }
        seo.set(id(pageKey, locale), { ...row, live: body['live'] === true, publishedAt: T })
        return ok({ purgeTargets: 12, purge: { done: 12, failed: 0, dropped: 0, queued: 0, calls: 1 } })
      }
      case 'getSettings':
        return ok({ settings, images: {} })
      case 'saveSettings':
        if (!purgeConfigured) return offline()
        settings = body as unknown as SiteSettings
        return ok({ settings, host: true, purge: { done: 1, failed: 0, dropped: 0, queued: 0, calls: 1 } })
      default:
        return null
    }
  }
}
