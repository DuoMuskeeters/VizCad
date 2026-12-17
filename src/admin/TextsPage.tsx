import { useCallback, useEffect, useMemo, useState } from 'react'
import { useBlocker, useNavigate } from '@tanstack/react-router'
import { Languages } from 'lucide-react'
import { Badge, type BadgeTone } from '#/components/ui/Badge'
import { Button } from '#/components/ui/Button'
import { CheckboxField } from '#/components/ui/Checkbox'
import { Dialog, DialogContent, DialogFooter } from '#/components/ui/Dialog'
import { EmptyState } from '#/components/ui/EmptyState'
import { Field } from '#/components/ui/Field'
import { Input, Textarea } from '#/components/ui/Input'
import { InlineAlert } from '#/components/ui/Notice'
import { PageHeader } from '#/components/ui/PageHeader'
import { Select } from '#/components/ui/Select'
import { Skeleton } from '#/components/ui/Skeleton'
import { useToast } from '#/components/ui/Toast'
import { LOCALE_NAMES, LOCALES } from '#/i18n/locales'
import { keysOfGroup, textGroups, type TextGroup } from '#/i18n/marketing'
import type { AdminTextList, AdminTextRow, TextsPublished } from '#/shared/cmsTypes'
import { useAdminInfo } from './AdminLayout'
import { AdminLink } from './AdminLink'
import { cmsCall, type CmsFailure } from './api'
import { failureText } from './failures'
import { adminPaths, type TextsSearch } from './routes'
import { useAdminText } from './text'

type Load = { readonly status: 'loading' } | { readonly status: 'error'; readonly failure: CmsFailure } | { readonly status: 'ready'; readonly list: AdminTextList }

/** What the admin typed for a row: the text, and for hideable keys (FAQ) whether the item is hidden in this locale. */
interface Edit {
  readonly text: string
  readonly hidden: boolean
}

/** Groups that have keys today (`blog` and `legal` fill in with their pages). */
const groups = textGroups.filter((group) => keysOfGroup(group).length > 0)

const initialEdit = (row: AdminTextRow): Edit => {
  const current = row.draft ?? row.live
  return row.hideable && current === '' ? { text: '', hidden: true } : { text: current ?? '', hidden: false }
}

/**
 * The draft value a row's edit asks for, compared with what is published: null drops the draft (the edit equals the
 * live value). A plain key's '' resets it to its default on publish; a hideable key's '' hides the item (docs/12 §5.1).
 */
export const draftOf = (row: AdminTextRow, edit: Edit): string | null => {
  if (row.hideable) {
    const wanted = edit.hidden ? '' : edit.text.trim() === '' ? null : edit.text.trim()
    return wanted === row.live ? null : wanted
  }
  const wanted = edit.text.trim()
  return wanted === (row.live ?? '') ? null : wanted
}

const isDirty = (row: AdminTextRow, edit: Edit | undefined) => edit !== undefined && draftOf(row, edit) !== row.draft

const state = (row: AdminTextRow, edit: Edit): { readonly tone: BadgeTone; readonly label: keyof ReturnType<typeof useAdminText>['text']['texts'] } => {
  if (row.missing && draftOf(row, edit) === null && row.draft === null) return { tone: 'warn', label: 'stateMissing' }
  if (row.draft !== null) return { tone: 'accent', label: 'stateDraft' }
  if (row.stale) return { tone: 'warn', label: 'stateStale' }
  if (row.hideable && row.live === '') return { tone: 'neutral', label: 'stateHidden' }
  if (row.live !== null) return { tone: 'neutral', label: 'stateCustom' }
  return { tone: 'neutral', label: 'stateDefault' }
}

/**
 * `/admin/cms/texts?page=landing&locale=tr` (docs/12 §9 "Site metinleri", §5): one page group in one locale. Edits are
 * saved as drafts (`saveTextDrafts`); "Publish" saves what is left and moves the group's drafts live in one batch with
 * one purge (`publishTexts`). English sits beside each field; parameter and length errors show under their field.
 */
export const TextsPage = ({ search }: { search: TextsSearch }) => {
  const { text } = useAdminText()
  const { toast } = useToast()
  const navigate = useNavigate()
  const { purgeConfigured } = useAdminInfo()
  const { group, locale, missingOnly } = search
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [edits, setEdits] = useState<Readonly<Record<string, Edit>>>({})
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState<'save' | 'publish' | 'discard' | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoad({ status: 'loading' })
    void cmsCall<AdminTextList>('listSiteTexts', { locale, group }).then((result) => {
      if (cancelled) return
      setLoad(result.ok ? { status: 'ready', list: result.data } : { status: 'error', failure: result })
      setEdits(result.ok ? Object.fromEntries(result.data.rows.map((row) => [row.key, initialEdit(row)])) : {})
      setErrors({})
    })
    return () => {
      cancelled = true
    }
  }, [locale, group, attempt])

  const rows = useMemo(() => (load.status === 'ready' ? load.list.rows : []), [load])
  const dirtyRows = useMemo(() => rows.filter((row) => isDirty(row, edits[row.key])), [rows, edits])
  const draftCount = rows.filter((row) => row.draft !== null).length
  const dirty = dirtyRows.length > 0

  useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && current.pathname !== next.pathname && !window.confirm(text.texts.unsaved),
    enableBeforeUnload: () => dirty,
  })

  const go = (next: Partial<TextsSearch>) => {
    if (dirty && !window.confirm(text.texts.unsaved)) return
    void navigate({ href: adminPaths.texts({ ...search, ...next }), replace: true })
  }

  const fail = (failure: CmsFailure) => {
    if ((failure.error === 'TextTooLong' || failure.error === 'PlaceholderMismatch') && failure.field !== undefined) {
      const message = failure.error === 'TextTooLong' ? text.errors.tooLong(failure.max ?? 0) : text.texts.placeholderMismatch
      setErrors((e) => ({ ...e, [failure.field ?? '']: message }))
      document.querySelector<HTMLElement>(`[data-text-key="${failure.field}"]`)?.focus()
      return
    }
    toast({ title: failureText(text, failure), tone: 'danger' })
  }

  /** Saves the dirty rows; false when the server refused (the error is shown). */
  const saveDirty = async (): Promise<boolean> => {
    if (dirtyRows.length === 0) return true
    const drafts = dirtyRows.map((row) => ({ key: row.key, locale, value: draftOf(row, edits[row.key] ?? initialEdit(row)) }))
    const result = await cmsCall<{ saved: number }>('saveTextDrafts', { drafts })
    if (!result.ok) {
      fail(result)
      return false
    }
    return true
  }

  const save = async () => {
    setBusy('save')
    setErrors({})
    const count = dirtyRows.length
    const done = await saveDirty()
    setBusy(null)
    if (!done) return
    toast({ title: text.texts.saved(count), tone: 'success' })
    reload()
  }

  const publish = async () => {
    setBusy('publish')
    setErrors({})
    if (!(await saveDirty())) return setBusy(null)
    const result = await cmsCall<TextsPublished>('publishTexts', { group, locale })
    setBusy(null)
    if (!result.ok) {
      fail(result)
      return reload()
    }
    toast({ title: result.data.published === 0 ? text.texts.nothing : text.texts.published(result.data.published, result.data.purge?.done ?? result.data.purgeTargets, result.data.host), tone: 'success' })
    reload()
  }

  const discard = async () => {
    setBusy('discard')
    const result = await cmsCall<{ discarded: boolean }>('discardTextDrafts', { group, locale })
    setBusy(null)
    setConfirmDiscard(false)
    if (!result.ok) return fail(result)
    toast({ title: text.texts.discarded, tone: 'success' })
    reload()
  }

  const pending = draftCount + dirtyRows.filter((row) => row.draft === null).length
  const visible = missingOnly ? rows.filter((row) => row.missing || (locale !== 'en' && row.live === null && row.code === null)) : rows

  return (
    <>
      <PageHeader
        title={text.texts.title}
        subtitle={text.texts.subtitle}
        actions={
          <>
            <Button variant="danger-quiet" onClick={() => setConfirmDiscard(true)} {...(draftCount === 0 ? { disabledReason: text.texts.nothing } : {})}>
              {text.texts.discard}
            </Button>
            <Button loading={busy === 'save'} onClick={() => void save()} {...(dirty ? {} : { disabledReason: text.texts.noChanges })}>
              {text.texts.save(dirtyRows.length)}
            </Button>
            <Button
              variant="primary"
              loading={busy === 'publish'}
              onClick={() => void publish()}
              {...(!purgeConfigured ? { disabledReason: text.gate.purgeOff } : pending === 0 ? { disabledReason: text.texts.nothing } : {})}
            >
              {text.texts.publish(pending)}
            </Button>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label={text.texts.group} className="hidden lg:block">
          <ul className="grid gap-0.5">
            {groups.map((g) => (
              <li key={g}>
                <AdminLink
                  href={adminPaths.texts({ ...search, group: g })}
                  aria-current={g === group ? 'page' : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    go({ group: g })
                  }}
                  className="flex min-h-11 items-center rounded-md px-2.5 text-md text-text-2 hover:bg-surface hover:text-text aria-[current=page]:bg-surface aria-[current=page]:font-medium aria-[current=page]:text-text"
                >
                  {text.texts.groups[g] ?? g}
                </AdminLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="grid min-w-0 content-start gap-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end lg:grid-cols-[minmax(0,16rem)_auto]">
            <Field label={text.texts.group} className="lg:hidden">
              <Select value={group} onValueChange={(value) => go({ group: value as TextGroup })} options={groups.map((g) => ({ value: g, label: text.texts.groups[g] ?? g }))} />
            </Field>
            <Field label={text.texts.language}>
              <Select value={locale} onValueChange={(value) => go({ locale: value as TextsSearch['locale'] })} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} />
            </Field>
            <CheckboxField label={text.texts.missingOnly} checked={missingOnly} onCheckedChange={(on) => go({ missingOnly: on === true })} className="min-h-11" />
          </div>

          {load.status === 'loading' ? (
            <div className="grid gap-3" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-24 w-full" />
              ))}
            </div>
          ) : load.status === 'error' ? (
            <InlineAlert title={failureText(text, load.failure)} action={<Button onClick={reload}>{text.gate.retry}</Button>} />
          ) : visible.length === 0 ? (
            <EmptyState icon={<Languages />} title={missingOnly ? text.texts.noMissing : text.texts.empty} />
          ) : (
            <ul className="grid gap-3">
              {visible.map((row) => (
                <TextRow
                  key={row.key}
                  row={row}
                  locale={locale}
                  edit={edits[row.key] ?? initialEdit(row)}
                  error={errors[row.key]}
                  onChange={(edit) => {
                    setEdits((e) => ({ ...e, [row.key]: edit }))
                    setErrors((e) => (e[row.key] === undefined ? e : Object.fromEntries(Object.entries(e).filter(([k]) => k !== row.key))))
                  }}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      <Dialog open={confirmDiscard} onOpenChange={(o) => (o ? null : setConfirmDiscard(false))}>
        <DialogContent
          title={text.texts.discard}
          closeLabel={text.picker.close}
          footer={
            <DialogFooter>
              <Button onClick={() => setConfirmDiscard(false)}>{text.list.cancel}</Button>
              <Button variant="danger" loading={busy === 'discard'} onClick={() => void discard()}>
                {text.texts.discard}
              </Button>
            </DialogFooter>
          }
        >
          <p>{text.texts.discardConfirm}</p>
        </DialogContent>
      </Dialog>
    </>
  )
}

const TextRow = ({ row, locale, edit, error, onChange }: { row: AdminTextRow; locale: string; edit: Edit; error: string | undefined; onChange: (edit: Edit) => void }) => {
  const { text } = useAdminText()
  const badge = state(row, edit)
  const long = row.max > 90
  const control = {
    'data-text-key': row.key,
    value: edit.text,
    lang: locale,
    maxLength: row.max,
    disabled: edit.hidden,
    placeholder: row.code ?? (locale === 'en' ? row.english : text.texts.placeholder),
    onChange: (e: { target: { value: string } }) => onChange({ ...edit, text: e.target.value }),
  }
  const hint = (
    <span className="flex flex-wrap gap-x-3">
      <span className={edit.text.length > row.max ? 'text-danger' : undefined}>{text.texts.counter(edit.text.length, row.max)}</span>
      {row.placeholders.length === 0 ? null : <span>{text.texts.params(row.placeholders.map((p) => `{${p}}`).join(' '))}</span>}
      {isDirty(row, edit) ? <span className="text-warn-text">{text.texts.unsaved}</span> : null}
    </span>
  )
  return (
    <li className="grid gap-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-sm text-text-2 [overflow-wrap:anywhere]">{row.key}</span>
        <Badge tone={badge.tone}>{text.texts[badge.label] as string}</Badge>
      </div>
      {locale === 'en' ? null : (
        <p lang="en" className="text-md text-text-3 [overflow-wrap:anywhere]">
          <span className="sr-only">{`${text.texts.english}: `}</span>
          {row.english}
        </p>
      )}
      <Field label={<span className="sr-only">{`${row.key} (${locale})`}</span>} hint={hint} error={error}>
        {long ? <Textarea rows={3} {...control} /> : <Input {...control} />}
      </Field>
      {row.hideable && locale !== 'en' ? (
        <CheckboxField label={text.texts.hideable} checked={edit.hidden} onCheckedChange={(on) => onChange({ ...edit, hidden: on === true })} />
      ) : null}
    </li>
  )
}
