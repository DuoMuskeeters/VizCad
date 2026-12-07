import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { createClientOnlyFn } from '@tanstack/react-start'
import { Scale } from 'lucide-react'
import { Badge } from '#/components/ui/Badge'
import { Button } from '#/components/ui/Button'
import { Dialog, DialogContent, DialogFooter } from '#/components/ui/Dialog'
import { Field } from '#/components/ui/Field'
import { Input, Textarea } from '#/components/ui/Input'
import { InlineAlert, Notice } from '#/components/ui/Notice'
import { PageHeader } from '#/components/ui/PageHeader'
import { Skeleton } from '#/components/ui/Skeleton'
import { useToast } from '#/components/ui/Toast'
import { LOCALE_NAMES, type Locale } from '#/i18n/locales'
import {
  type AdminLegalDoc,
  type AdminLegalDraft,
  type AdminLegalList,
  LEGAL_LIMITS,
  type LegalPreview,
  type LegalPublished,
  legalKinds,
} from '#/shared/legalTypes'
import { paths } from '#/shared/marketingRoutes'
import { useAdminInfo } from './AdminLayout'
import { AdminLink } from './AdminLink'
import { cmsCall, type CmsFailure } from './api'
import { failureText } from './failures'
import { type LegalText, legalText } from './legalText'
import { adminPaths } from './routes'
import { type AdminText, useAdminText } from './text'

const loadEditor = createClientOnlyFn(() => import('./MarkdownEditor.client'))
const MarkdownEditor = lazy(loadEditor)

type Load = { readonly status: 'loading' } | { readonly status: 'error'; readonly failure: CmsFailure } | { readonly status: 'ready'; readonly list: AdminLegalList }

const why = (reason: string | undefined) => (reason === undefined ? {} : { disabledReason: reason })
const bytes = (value: string) => new TextEncoder().encode(value).length
const DAY = 86_400

/** `YYYY-MM-DD` (UTC) ↔ Unix seconds at 00:00 UTC: the date input's value. */
export const dayOf = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10)
export const secondsOfDay = (day: string): number | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (match === null) return null
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000 / DAY) * DAY
}

const dateText = (seconds: number, locale: Locale) => new Date(seconds * 1000).toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'UTC' })

/** One sentence for a failed legal call: the legal tags here, everything else through the shared failureText. */
const legalFailure = (text: AdminText, l: LegalText, failure: CmsFailure): string =>
  failure.error === 'LegalImmutable'
    ? l.errors.immutable
    : failure.error === 'LegalUnavailable'
      ? l.errors.unavailable
      : failure.error === 'PublishBlocked' && failure.reason === 'invalid-fields' && failure.fields?.includes('effectiveAt') === true
        ? l.errors.effectiveAt
        : failureText(text, failure)

const useLegalList = () => {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  useEffect(() => {
    let cancelled = false
    void cmsCall<AdminLegalList>('listLegal').then((result) => {
      if (!cancelled) setLoad(result.ok ? { status: 'ready', list: result.data } : { status: 'error', failure: result })
    })
    return () => {
      cancelled = true
    }
  }, [attempt])
  return { load, reload }
}

const Loading = () => {
  const { text } = useAdminText()
  return (
    <div className="grid gap-3" aria-busy="true">
      <span className="sr-only">{text.gate.loading}</span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-40 w-full" />
    </div>
  )
}

/**
 * `/admin/cms/legal` (docs/12 §8.2, 6e): every document per locale with its version in force and its draft. A draft
 * starts from the latest published text (or the seeded DRAFT); publishing makes it the next immutable version.
 * Desktop first, complete on mobile: one column of cards, every action a ≥ 44 px button.
 */
export const LegalPage = () => {
  const { text, locale } = useAdminText()
  const l = legalText(locale)
  const navigate = useNavigate()
  const { toast } = useToast()
  const { load, reload } = useLegalList()
  const [busy, setBusy] = useState<string | null>(null)

  if (load.status === 'loading') return <Loading />
  if (load.status === 'error') return <InlineAlert title={legalFailure(text, l, load.failure)} action={<Button onClick={reload}>{text.gate.retry}</Button>} />

  const start = async (doc: AdminLegalDoc) => {
    if (doc.draft !== null) return void navigate({ href: adminPaths.legalDraft(doc.draft.id) })
    setBusy(`${doc.kind}.${doc.locale}`)
    const result = await cmsCall<AdminLegalDraft>('createLegalDraft', { kind: doc.kind, locale: doc.locale })
    setBusy(null)
    if (!result.ok) return toast({ title: legalFailure(text, l, result), tone: 'danger' })
    void navigate({ href: adminPaths.legalDraft(result.data.id) })
  }

  const { list } = load
  return (
    <div className="grid gap-6">
      <PageHeader title={l.title} subtitle={l.subtitle} />
      <Notice tone="warn">{l.reviewNote}</Notice>
      {list.controllerSet ? null : (
        <InlineAlert
          title={l.controllerMissing}
          action={
            <Button asChild>
              <AdminLink href={adminPaths.settings()}>{l.toSettings}</AdminLink>
            </Button>
          }
        />
      )}
      {legalKinds.map((kind) => (
        <section key={kind} aria-labelledby={`legal-${kind}`} className="grid gap-2 rounded-lg border border-line p-4">
          <h2 id={`legal-${kind}`} className="flex items-center gap-2 text-lg font-medium text-text">
            <Scale aria-hidden className="size-4.5 text-text-3" />
            {l.kinds[kind]}
          </h2>
          <ul className="grid divide-y divide-line">
            {list.docs
              .filter((doc) => doc.kind === kind)
              .map((doc) => {
                const current = doc.versions[0]
                return (
                  <li key={doc.locale} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
                    <div className="grid min-w-0 gap-0.5">
                      <p className="font-medium text-text">{LOCALE_NAMES[doc.locale]}</p>
                      <p className="flex flex-wrap items-center gap-2 text-sm text-text-3">
                        <span>{current === undefined ? l.notPublished : l.current(current.version, dateText(current.effectiveAt, locale))}</span>
                        {doc.draft === null ? null : <Badge tone="warn">{l.draft(doc.draft.version)}</Badge>}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {current === undefined ? null : (
                        <Button asChild variant="ghost">
                          <a href={paths.legal(doc.locale, doc.kind)} target="_blank" rel="noreferrer">
                            {l.view}
                          </a>
                        </Button>
                      )}
                      <Button loading={busy === `${doc.kind}.${doc.locale}`} onClick={() => void start(doc)}>
                        {doc.draft !== null ? l.editDraft : current === undefined ? l.firstVersion : l.newVersion}
                      </Button>
                    </div>
                  </li>
                )
              })}
          </ul>
        </section>
      ))}
    </div>
  )
}

interface Form {
  readonly title: string
  readonly contentMd: string
  readonly changeSummary: string
  readonly effectiveDay: string
}

const formOf = (draft: AdminLegalDraft): Form => ({ title: draft.title, contentMd: draft.contentMd, changeSummary: draft.changeSummary ?? '', effectiveDay: dayOf(draft.effectiveAt) })

/** `/admin/cms/legal/$id`: the draft editor (title, effective date, change summary, text), preview, discard, publish. */
export const LegalDraftPage = ({ draftId }: { draftId: string }) => {
  const { text, locale } = useAdminText()
  const l = legalText(locale)
  const { load, reload } = useLegalList()
  if (load.status === 'loading') return <Loading />
  if (load.status === 'error') return <InlineAlert title={legalFailure(text, l, load.failure)} action={<Button onClick={reload}>{text.gate.retry}</Button>} />
  const doc = load.list.docs.find((d) => d.draft?.id === draftId)
  if (doc?.draft == null)
    return (
      <InlineAlert
        title={l.missingDraft}
        action={
          <Button asChild>
            <AdminLink href={adminPaths.legal()}>{l.back}</AdminLink>
          </Button>
        }
      />
    )
  return <LegalEditor key={draftId} doc={doc} draft={doc.draft} controllerSet={load.list.controllerSet} />
}

const LegalEditor = ({ doc, draft: initial, controllerSet }: { doc: AdminLegalDoc; draft: AdminLegalDraft; controllerSet: boolean }) => {
  const { text, locale } = useAdminText()
  const l = legalText(locale)
  const navigate = useNavigate()
  const { toast } = useToast()
  const { purgeConfigured } = useAdminInfo()
  const [draft, setDraft] = useState(initial)
  const [form, setForm] = useState<Form>(() => formOf(initial))
  const [busy, setBusy] = useState<'save' | 'preview' | 'publish' | 'discard' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<LegalPreview | null>(null)
  const [ask, setAsk] = useState<'publish' | 'discard' | null>(null)
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }))
  const saved = useMemo(() => formOf(draft), [draft])
  const dirty = form.title !== saved.title || form.contentMd !== saved.contentMd || form.changeSummary !== saved.changeSummary || form.effectiveDay !== saved.effectiveDay
  const editorLabels = useMemo(() => ({ ...text.toolbar, toolbar: l.content }), [text, l])

  // Leaving with unsaved text asks first (a reload or a closed tab).
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const effectiveAt = secondsOfDay(form.effectiveDay)
  const contentBytes = bytes(form.contentMd)

  const save = async (): Promise<boolean> => {
    if (effectiveAt === null) {
      setError(text.errors.required)
      return false
    }
    setBusy('save')
    setError(null)
    const result = await cmsCall<AdminLegalDraft>('saveLegalDraft', {
      id: draft.id,
      title: form.title,
      contentMd: form.contentMd,
      changeSummary: form.changeSummary.trim() === '' ? null : form.changeSummary,
      effectiveAt,
    })
    setBusy(null)
    if (!result.ok) {
      setError(legalFailure(text, l, result))
      return false
    }
    setDraft(result.data)
    setForm(formOf(result.data))
    return true
  }

  const showPreview = async () => {
    if (dirty && !(await save())) return
    setBusy('preview')
    const result = await cmsCall<LegalPreview>('previewLegal', { id: draft.id })
    setBusy(null)
    if (!result.ok) return setError(legalFailure(text, l, result))
    setPreview(result.data)
  }

  const publish = async () => {
    setBusy('publish')
    const result = await cmsCall<LegalPublished>('publishLegal', { id: draft.id })
    setBusy(null)
    setAsk(null)
    if (!result.ok) return setError(legalFailure(text, l, result))
    const left = result.data.purge?.queued ?? 0
    toast({ title: l.published(result.data.version), ...(left > 0 ? { description: l.purgeLeft(left) } : {}), tone: 'success' })
    void navigate({ href: adminPaths.legal() })
  }

  const discard = async () => {
    setBusy('discard')
    const result = await cmsCall<{ discarded: boolean }>('discardLegalDraft', { id: draft.id })
    setBusy(null)
    setAsk(null)
    if (!result.ok) return setError(legalFailure(text, l, result))
    toast({ title: l.discarded, tone: 'success' })
    void navigate({ href: adminPaths.legal() })
  }

  const publishReason = !purgeConfigured
    ? text.gate.purgeOff
    : dirty
      ? l.blockedDirty
      : draft.marked
        ? l.blockedMarker
        : draft.needsController && !controllerSet
          ? l.blockedController
          : undefined

  const kindName = l.kinds[doc.kind]
  return (
    <div className="grid gap-6">
      <PageHeader
        breadcrumb={{ label: text.nav.label, items: [{ label: l.back, href: adminPaths.legal() }, { label: kindName }] }}
        linkAs={AdminLink}
        title={l.editorTitle(kindName, LOCALE_NAMES[doc.locale], draft.version)}
        badge={<Badge tone="warn">{l.draft(draft.version)}</Badge>}
        actions={
          <>
            <Button variant="danger-quiet" onClick={() => setAsk('discard')} loading={busy === 'discard'}>
              {l.discard}
            </Button>
            <Button onClick={() => void save()} loading={busy === 'save'} {...why(dirty ? undefined : l.saved)}>
              {l.save}
            </Button>
            <Button variant="primary" onClick={() => setAsk('publish')} loading={busy === 'publish'} {...why(publishReason)}>
              {l.publish}
            </Button>
          </>
        }
      />

      {error === null ? null : <InlineAlert title={error} />}
      {draft.marked ? <Notice tone="warn">{l.blockedMarker}</Notice> : null}
      {draft.needsController && !controllerSet ? (
        <InlineAlert
          title={l.controllerMissing}
          action={
            <Button asChild>
              <AdminLink href={adminPaths.settings()}>{l.toSettings}</AdminLink>
            </Button>
          }
        />
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 app:grid-cols-[minmax(0,1fr)_20rem] app:items-start">
        <section className="grid min-w-0 gap-4" aria-label={l.content}>
          <div className="flex gap-2" role="group" aria-label={l.preview}>
            <Button variant={preview === null ? 'primary' : 'ghost'} aria-pressed={preview === null} onClick={() => setPreview(null)}>
              {l.edit}
            </Button>
            <Button variant={preview === null ? 'ghost' : 'primary'} aria-pressed={preview !== null} loading={busy === 'preview'} onClick={() => void showPreview()}>
              {l.preview}
            </Button>
          </div>
          {preview !== null ? (
            <article className="grid gap-4 rounded-lg border border-line p-4" lang={doc.locale}>
              <p className="text-sm text-text-3">{preview.controllerFilled ? l.previewNote : l.previewUnfilled}</p>
              <h2 className="font-heading text-2xl tracking-heading text-text">{preview.title}</h2>
              {/* Rendered and sanitized by the server's renderer (previewLegal), the same as publishing does. */}
              <div className="blog-prose" dangerouslySetInnerHTML={{ __html: preview.contentHtml }} />
            </article>
          ) : (
            <div className="grid gap-1.5">
              <span id="legal-content-label" className="text-md font-medium app:text-base">
                {l.content}
              </span>
              <Suspense fallback={<Textarea aria-labelledby="legal-content-label" value={form.contentMd} rows={18} onChange={(e) => set('contentMd', e.target.value)} />}>
                <MarkdownEditor value={form.contentMd} onChange={(v) => set('contentMd', v)} label={l.content} labels={editorLabels} />
              </Suspense>
              <p className={`text-sm ${contentBytes > LEGAL_LIMITS.contentMd ? 'text-danger' : 'text-text-3'}`}>
                {`${Math.ceil(contentBytes / 1024)} / ${LEGAL_LIMITS.contentMd / 1024} KB`}
              </p>
            </div>
          )}
        </section>

        <aside className="grid min-w-0 gap-4 rounded-lg border border-line p-4">
          <Field label={l.docTitle}>
            <Input value={form.title} maxLength={LEGAL_LIMITS.title} onChange={(e) => set('title', e.target.value)} />
          </Field>
          <Field label={l.effectiveAt} hint={l.effectiveHint} {...(form.effectiveDay !== '' && effectiveAt === null ? { error: text.errors.required } : {})}>
            <Input type="date" value={form.effectiveDay} min="2020-01-01" max="2099-12-31" onChange={(e) => set('effectiveDay', e.target.value)} />
          </Field>
          <Field label={l.changeSummary} hint={l.changeHint}>
            <Textarea value={form.changeSummary} rows={3} maxLength={LEGAL_LIMITS.changeSummary} onChange={(e) => set('changeSummary', e.target.value)} />
          </Field>
          {doc.versions.length === 0 ? null : (
            <div className="grid gap-1 text-sm text-text-3">
              {doc.versions.map((v) => (
                <a key={v.version} href={`${paths.legal(doc.locale, doc.kind)}/v/${v.version}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center hover:text-text hover:underline">
                  {`v${v.version} · ${dateText(v.effectiveAt, locale)}`}
                </a>
              ))}
            </div>
          )}
        </aside>
      </div>

      <Dialog open={ask !== null} onOpenChange={(open) => (open ? null : setAsk(null))}>
        <DialogContent
          closeLabel={text.dialog.close}
          title={ask === 'publish' ? l.publishTitle(draft.version) : l.discard}
          footer={
            <DialogFooter>
              <Button onClick={() => setAsk(null)}>{l.cancel}</Button>
              {ask === 'publish' ? (
                <Button variant="primary" loading={busy === 'publish'} onClick={() => void publish()}>
                  {l.confirm}
                </Button>
              ) : (
                <Button variant="danger" loading={busy === 'discard'} onClick={() => void discard()}>
                  {l.confirmDiscard}
                </Button>
              )}
            </DialogFooter>
          }
        >
          <p>{ask === 'publish' ? l.publishConfirm : l.discardConfirm}</p>
        </DialogContent>
      </Dialog>
    </div>
  )
}
