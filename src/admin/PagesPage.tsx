import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Badge } from '#/components/ui/Badge'
import { Button } from '#/components/ui/Button'
import { Field } from '#/components/ui/Field'
import { Input, Textarea } from '#/components/ui/Input'
import { InlineAlert, Notice } from '#/components/ui/Notice'
import { PageHeader } from '#/components/ui/PageHeader'
import { Skeleton } from '#/components/ui/Skeleton'
import { SwitchRow } from '#/components/ui/Switch'
import { TabNav, TabNavLink } from '#/components/ui/Tabs'
import { useToast } from '#/components/ui/Toast'
import { LOCALE_NAMES, LOCALES, type Locale } from '#/i18n/locales'
import { codeText, isMarketingKey } from '#/i18n/marketing'
import { type AdminPage, type AdminPageList, type AdminPageLocale, PAGE_SEO_LIMITS, type PageChanged, type PageSeoFields, SEO_HINTS, type SeoPage } from '#/shared/cmsTypes'

/** Pages whose route does not read the CMS yet (`/contact` keeps its texts in code until they join the registry). */
const NOT_WIRED: ReadonlyArray<SeoPage> = ['contact']
import { useAdminInfo } from './AdminLayout'
import { AdminLink } from './AdminLink'
import { ImageField } from './AssetsPage'
import { cmsCall, type CmsFailure } from './api'
import { failureText } from './failures'
import { formatDay } from './format'
import { adminPaths } from './routes'
import { type AdminText, useAdminText } from './text'

type Load = { readonly status: 'loading' } | { readonly status: 'error'; readonly failure: CmsFailure } | { readonly status: 'ready'; readonly list: AdminPageList }

const usePages = () => {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  useEffect(() => {
    let cancelled = false
    void cmsCall<AdminPageList>('listPages').then((result) => {
      if (!cancelled) setLoad(result.ok ? { status: 'ready', list: result.data } : { status: 'error', failure: result })
    })
    return () => {
      cancelled = true
    }
  }, [attempt])
  return { load, reload }
}

const sameSeo = (a: PageSeoFields, b: PageSeoFields) => a.title === b.title && a.description === b.description && a.ogAssetId === b.ogAssetId

const Loading = () => (
  <div className="grid gap-3" aria-busy="true">
    <Skeleton className="h-8 w-48" />
    <Skeleton className="h-40 w-full" />
  </div>
)

/** A page's state in one locale, in words (never a mark alone). */
const LocaleState = ({ state, text }: { state: AdminPageLocale; text: AdminText }) => (
  <span className="flex flex-wrap gap-1.5">
    <Badge tone={state.live ? 'accent' : 'neutral'}>{state.live ? text.pages.live : text.pages.fallback}</Badge>
    {state.missing.length === 0 ? null : <Badge tone="warn">{text.pages.missing(state.missing.length)}</Badge>}
    {state.textDrafts === 0 ? null : <Badge tone="neutral">{text.pages.drafts(state.textDrafts)}</Badge>}
    {sameSeo(state.seo, state.draft) ? null : <Badge tone="neutral">{text.pages.seoDraft}</Badge>}
  </span>
)

/** `/admin/cms/pages` (docs/12 §9 "Sayfalar"): page × locale grid; each cell opens that page's settings in that locale. */
export const PagesPage = () => {
  const { text } = useAdminText()
  const { load, reload } = usePages()
  if (load.status === 'loading') return <Loading />
  if (load.status === 'error') return <InlineAlert title={failureText(text, load.failure)} action={<Button onClick={reload}>{text.gate.retry}</Button>} />
  return (
    <>
      <PageHeader title={text.pages.title} subtitle={text.pages.subtitle} />
      <div className="grid gap-6">
        {load.list.pages.map((page) => (
          <section key={page.pageKey} aria-labelledby={`page-${page.pageKey}`} className="grid gap-2">
            <h2 id={`page-${page.pageKey}`} className="flex flex-wrap items-baseline gap-x-3 text-lg font-heading text-text">
              {text.pages.names[page.pageKey] ?? page.pageKey}
              <span className="font-mono text-sm font-regular text-text-3">{page.path}</span>
            </h2>
            {NOT_WIRED.includes(page.pageKey) ? <p className="text-sm text-text-3">{text.pages.notWired}</p> : null}
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
              {LOCALES.map((locale) => (
                <li key={locale}>
                  <AdminLink
                    href={adminPaths.page(page.pageKey, locale)}
                    className="grid min-h-11 gap-1.5 rounded-md border border-line p-2.5 hover:border-line-strong focus-visible:border-accent"
                  >
                    <span className="text-md font-medium text-text">{LOCALE_NAMES[locale]}</span>
                    <LocaleState state={page.locales[locale]} text={text} />
                  </AdminLink>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}

const defaultText = (pageKey: SeoPage, field: 'title' | 'description', locale: Locale, page: AdminPage) => {
  const key = `${pageKey}.meta.${field}`
  return (isMarketingKey(key) ? codeText(key, locale) : undefined) ?? page.defaults[field]
}

/**
 * `/admin/cms/pages/$pageKey?locale=tr`: the page in one locale. The "publish in this language" switch (`setPageLive`) is
 * off while texts are missing, with the list (docs/12 §6.2, 03 §1 "disabled + why"). SEO fields are a draft until
 * "Publish SEO"; the search and social previews read the draft.
 */
export const PageDetail = ({ pageKey, locale }: { pageKey: SeoPage; locale: Locale }) => {
  const { text, locale: uiLocale } = useAdminText()
  const { toast } = useToast()
  const navigate = useNavigate()
  const { purgeConfigured } = useAdminInfo()
  const { load, reload } = usePages()
  const page = load.status === 'ready' ? load.list.pages.find((p) => p.pageKey === pageKey) : undefined
  const state = page?.locales[locale]
  const [form, setForm] = useState<PageSeoFields>({ title: null, description: null, ogAssetId: null })
  const [images, setImages] = useState<Readonly<Record<string, string>>>({})
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState<'live' | 'save' | 'publish' | null>(null)
  const [missing, setMissing] = useState<ReadonlyArray<string> | null>(null)

  useEffect(() => {
    if (state === undefined || load.status !== 'ready') return
    setForm(state.draft)
    setImages(load.list.images)
    setErrors({})
    setMissing(null)
  }, [state, load])

  if (load.status === 'loading') return <Loading />
  if (load.status === 'error') return <InlineAlert title={failureText(text, load.failure)} action={<Button onClick={reload}>{text.gate.retry}</Button>} />
  if (page === undefined || state === undefined) return <InlineAlert title={text.texts.unknownKey} />

  const dirty = !sameSeo(form, state.draft)
  const unpublished = !sameSeo(state.seo, state.draft)
  const offReason = purgeConfigured ? {} : { disabledReason: text.gate.purgeOff }
  const missingKeys = missing ?? state.missing
  const name = text.pages.names[pageKey] ?? pageKey

  const fail = (failure: CmsFailure) => {
    if (failure.error === 'TextTooLong' && failure.field !== undefined) return setErrors({ [failure.field]: text.errors.tooLong(failure.max ?? 0) })
    if (failure.error === 'TranslationIncomplete') return setMissing(failure.fields ?? [])
    toast({ title: failureText(text, failure), tone: 'danger' })
  }

  const setLive = async (live: boolean) => {
    setBusy('live')
    const result = await cmsCall<PageChanged>('setPageLive', { pageKey, locale, live })
    setBusy(null)
    if (!result.ok) return fail(result)
    const purged = result.data.purge?.done ?? result.data.purgeTargets
    toast({ title: live ? text.pages.wentLive(purged) : text.pages.wentOff(purged), tone: 'success' })
    reload()
  }

  const saveDraft = async (): Promise<boolean> => {
    setErrors({})
    const result = await cmsCall<{ saved: boolean }>('savePageSeoDraft', { pageKey, locale, ...form })
    if (!result.ok) {
      fail(result)
      return false
    }
    return true
  }

  const save = async () => {
    setBusy('save')
    const done = await saveDraft()
    setBusy(null)
    if (!done) return
    toast({ title: text.pages.draftSaved, tone: 'success' })
    reload()
  }

  const publish = async () => {
    setBusy('publish')
    if (dirty && !(await saveDraft())) return setBusy(null)
    const result = await cmsCall<PageChanged>('publishPageSeo', { pageKey, locale })
    setBusy(null)
    if (!result.ok) return fail(result)
    toast({ title: text.pages.seoPublished(result.data.purge?.done ?? result.data.purgeTargets), tone: 'success' })
    reload()
  }

  const titleDefault = defaultText(pageKey, 'title', locale, page) ?? ''
  const descriptionDefault = defaultText(pageKey, 'description', locale, page) ?? ''
  const ogUrl = form.ogAssetId === null ? null : (images[form.ogAssetId] ?? null)
  const switchReason = locale === 'en' ? text.pages.enAlways : !state.live && missingKeys.length > 0 ? text.pages.missingList : null

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: text.pages.back, href: adminPaths.pages() }, { label: name }]}
        breadcrumbLabel={text.nav.label}
        linkAs={AdminLink}
        title={name}
        subtitle={`${page.path} · ${state.publishedAt === null ? text.list.never : text.pages.lastPublished(formatDay(state.publishedAt, uiLocale))}`}
      />

      <TabNav aria-label={text.pages.languages} className="mb-5">
        {LOCALES.map((l) => (
          <TabNavLink
            key={l}
            href={adminPaths.page(pageKey, l)}
            current={l === locale}
            onClick={(event) => {
              event.preventDefault()
              void navigate({ href: adminPaths.page(pageKey, l), replace: true })
            }}
          >
            {`${LOCALE_NAMES[l]}${page.locales[l].live ? '' : ` · ${text.pages.fallback}`}`}
          </TabNavLink>
        ))}
      </TabNav>

      <div className="grid max-w-180 gap-8">
        {NOT_WIRED.includes(pageKey) ? <Notice tone="warn">{text.pages.notWired}</Notice> : null}
        <section aria-label={text.pages.liveTitle} className="grid gap-2">
          <SwitchRow
            label={text.pages.liveTitle}
            description={state.live ? text.pages.liveOn : text.pages.liveOff}
            checked={state.live}
            disabled={busy === 'live' || switchReason !== null || !purgeConfigured}
            onCheckedChange={(on) => void setLive(on)}
          />
          {locale === 'en' ? <p className="text-sm text-text-3">{text.pages.enAlways}</p> : null}
          {!purgeConfigured && locale !== 'en' ? <p className="text-sm text-text-3">{text.gate.purgeOff}</p> : null}
          {locale !== 'en' && !state.live && missingKeys.length > 0 ? (
            <Notice tone="warn">
              <p>{text.pages.missingList}</p>
              <ul className="mt-1 list-disc pl-5 font-mono text-sm [overflow-wrap:anywhere]">
                {missingKeys.map((key) => (
                  <li key={key}>{key}</li>
                ))}
              </ul>
              <p className="mt-2">
                <AdminLink href={adminPaths.texts({ group: pageKey, locale, missingOnly: true })} className="font-medium text-accent underline underline-offset-2">
                  {text.pages.openTexts}
                </AdminLink>
              </p>
            </Notice>
          ) : null}
          {state.textDrafts > 0 ? (
            <Notice>
              {text.pages.textDrafts(state.textDrafts)}{' '}
              <AdminLink href={adminPaths.texts({ group: pageKey, locale })} className="font-medium text-accent underline underline-offset-2">
                {text.pages.openTexts}
              </AdminLink>
            </Notice>
          ) : null}
        </section>

        <section aria-labelledby="seo-title" className="grid gap-4">
          <h2 id="seo-title" className="text-lg font-heading text-text">
            {text.pages.seo}
          </h2>
          {unpublished ? <Notice tone="warn">{text.pages.unpublished}</Notice> : null}
          <Field
            label={text.pages.seoTitle}
            error={errors['title']}
            hint={<SeoHint value={form.title ?? ''} hint={SEO_HINTS.metaTitle} max={PAGE_SEO_LIMITS.title} fallback={titleDefault} text={text} />}
          >
            <Input lang={locale} value={form.title ?? ''} maxLength={PAGE_SEO_LIMITS.title} placeholder={titleDefault} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
          </Field>
          <Field
            label={text.pages.seoDescription}
            error={errors['description']}
            hint={<SeoHint value={form.description ?? ''} hint={SEO_HINTS.metaDescription} max={PAGE_SEO_LIMITS.description} fallback={descriptionDefault} text={text} />}
          >
            <Textarea
              lang={locale}
              rows={3}
              value={form.description ?? ''}
              maxLength={PAGE_SEO_LIMITS.description}
              placeholder={descriptionDefault}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </Field>
          <ImageField
            label={text.pages.ogImage}
            hint={text.pages.ogHint}
            image={ogUrl === null ? null : { url: ogUrl }}
            chooseLabel={text.pages.chooseOg}
            removeLabel={text.pages.removeOg}
            emptyLabel={text.pages.noOg}
            onPick={(asset) => {
              setImages((i) => ({ ...i, [asset.id]: asset.url }))
              setForm((f) => ({ ...f, ogAssetId: asset.id }))
            }}
            onRemove={() => setForm((f) => ({ ...f, ogAssetId: null }))}
          />
          <div className="flex flex-wrap gap-2">
            <Button loading={busy === 'save'} onClick={() => void save()} {...(dirty ? {} : { disabledReason: text.texts.noChanges })}>
              {text.pages.saveDraft}
            </Button>
            <Button variant="primary" loading={busy === 'publish'} onClick={() => void publish()} {...(!dirty && !unpublished ? { disabledReason: text.pages.nothingToPublish } : offReason)}>
              {text.pages.publishSeo}
            </Button>
          </div>
          <SeoPreview path={page.path} locale={locale} title={form.title || titleDefault} description={form.description || descriptionDefault} ogUrl={ogUrl} />
        </section>
      </div>
    </>
  )
}

const SeoHint = ({ value, hint, max, fallback, text }: { value: string; hint: number; max: number; fallback: string; text: AdminText }) => (
  <span className="grid gap-0.5">
    <span className={value.length > hint ? 'text-warn-text' : undefined}>{text.editor.counter(value.length, hint, max)}</span>
    {value === '' && fallback !== '' ? <span className="[overflow-wrap:anywhere]">{text.pages.seoDefault(fallback)}</span> : null}
  </span>
)

const PreviewBox = ({ title, children }: { title: string; children: ReactNode }) => (
  <figure className="grid gap-1.5">
    <figcaption className="text-sm font-medium text-text-2">{title}</figcaption>
    <div className="rounded-md border border-line p-3">{children}</div>
  </figure>
)

/** Search result and social card as they would read (truncated like the hints suggest). */
const SeoPreview = ({ path, locale, title, description, ogUrl }: { path: string; locale: Locale; title: string; description: string; ogUrl: string | null }) => {
  const { text } = useAdminText()
  const host = typeof window === 'undefined' ? '' : window.location.host
  const cut = (value: string, n: number) => (value.length > n ? `${value.slice(0, n - 1)}…` : value)
  const url = locale === 'en' ? path : path === '/' ? `/${locale}` : `/${locale}${path}`
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <PreviewBox title={text.editor.serpPreview}>
        <p className="truncate text-sm text-text-3">{`${host}${url}`}</p>
        <p lang={locale} className="text-lg text-accent [overflow-wrap:anywhere]">
          {cut(title, SEO_HINTS.metaTitle)}
        </p>
        <p lang={locale} className="text-sm text-text-2 [overflow-wrap:anywhere]">
          {cut(description, SEO_HINTS.metaDescription)}
        </p>
      </PreviewBox>
      <PreviewBox title={text.editor.socialPreview}>
        {ogUrl === null ? null : <img src={ogUrl} alt="" className="mb-2 aspect-[1200/630] w-full rounded-sm object-cover" loading="lazy" />}
        <p className="text-xs uppercase text-text-3">{host}</p>
        <p lang={locale} className="font-medium text-text [overflow-wrap:anywhere]">
          {title}
        </p>
        <p lang={locale} className="text-sm text-text-2 [overflow-wrap:anywhere]">
          {cut(description, 120)}
        </p>
      </PreviewBox>
    </div>
  )
}
