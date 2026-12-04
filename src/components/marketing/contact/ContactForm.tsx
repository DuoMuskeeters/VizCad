import { type FormEvent, useEffect, useRef, useState } from 'react'
import { CircleAlertIcon as CircleAlert, CircleCheckIcon as CircleCheck } from '#/components/staticIcons'
import { turnstileSiteKey } from '#/auth/Turnstile'
import { Field } from '#/components/ui/Field'
import { Input, Textarea } from '#/components/ui/Input'
import type { Locale } from '#/i18n/locales'
import {
  CONTACT_ENDPOINT,
  CONTACT_LIMITS,
  CONTACT_TURNSTILE_ACTION,
  type ContactFailure,
  type ContactProblem,
  checkContactFields,
  contactFailureOf,
} from '#/shared/contact'
import { type ContactTexts, failureText } from './texts'

/** Turnstile's implicit-render script: it finds `.cf-turnstile` and writes the token into a hidden field of the form. */
const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js'
/** The widget usually has a token within a second or two; a submit before that waits this long for it. */
const TOKEN_WAIT_MS = 6000

type FieldName = 'name' | 'email' | 'company' | 'message'
type Problems = Partial<Record<FieldName, ContactProblem>>
type Status = { readonly kind: 'idle' } | { readonly kind: 'sending' } | { readonly kind: 'sent' } | { readonly kind: 'failed'; readonly failure: ContactFailure }

const problemText = (texts: ContactTexts, field: FieldName, problem: ContactProblem | undefined): string | undefined => {
  if (problem === undefined) return undefined
  if (field === 'name') return problem === 'required' ? texts.nameRequired : problem === 'tooLong' ? texts.nameTooLong : texts.nameInvalid
  if (field === 'email') return problem === 'required' ? texts.emailRequired : texts.emailInvalid
  if (field === 'company') return problem === 'tooLong' ? texts.companyTooLong : texts.companyInvalid
  return problem === 'required' ? texts.messageRequired : texts.messageTooLong
}

const fieldValue = (data: FormData, name: string) => {
  const value = data.get(name)
  return typeof value === 'string' ? value : ''
}

/** The Turnstile global (the implicit widget); typed locally because auth/Turnstile.tsx declares a narrower one. */
type ImplicitTurnstile = { readonly reset?: (target: HTMLElement) => void; readonly remove?: (target: HTMLElement) => void }
const turnstileApi = () => (window as unknown as { turnstile?: ImplicitTurnstile }).turnstile

/** A Turnstile token is single use: every failed send needs a fresh one. */
const turnstileReset = (widget: HTMLElement | null) => {
  if (widget !== null) turnstileApi()?.reset?.(widget)
}

/** The form goes away after a send: drop the widget with it, or Turnstile keeps refreshing a missing one. */
const turnstileRemove = (widget: HTMLElement | null) => {
  if (widget !== null) turnstileApi()?.remove?.(widget)
}

const tokenOf = (form: HTMLFormElement) => fieldValue(new FormData(form), 'turnstileToken')

const waitForToken = async (form: HTMLFormElement) => {
  for (let waited = 0; tokenOf(form) === '' && waited < TOKEN_WAIT_MS; waited += 200) await new Promise((resolve) => setTimeout(resolve, 200))
  return tokenOf(form)
}

/**
 * The contact form (docs/12 §8.1, 03 §2.18). Server-rendered as a real `<form method="post">`: before hydration or
 * without our script it posts to `/api/contact`, which answers with a 303 to the result page, and the browser's own
 * checks (`required`, `maxLength`, `type=email`) apply. Once hydrated it checks the fields itself (errors under each
 * field), sends JSON and shows the result in place. Turnstile is the implicit widget in both cases; its container is
 * left to Cloudflare's script (`dangerouslySetInnerHTML` keeps React from touching the iframe it inserts). `locale` is
 * the URL's (the result page to land on); `language` is the language the page is shown in (English in a closed locale).
 */
export function ContactForm({ locale, language = locale, texts }: { readonly locale: Locale; readonly language?: Locale; readonly texts: ContactTexts }) {
  const [hydrated, setHydrated] = useState(false)
  const [problems, setProblems] = useState<Problems>({})
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const widget = useRef<HTMLDivElement>(null)
  const result = useRef<HTMLDivElement>(null)
  const siteKey = turnstileSiteKey()

  useEffect(() => setHydrated(true), [])
  useEffect(() => {
    if (status.kind === 'sent' || status.kind === 'failed') result.current?.focus()
  }, [status])

  const clear = (field: FieldName) => () => setProblems((current) => (current[field] === undefined ? current : { ...current, [field]: undefined }))

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (status.kind === 'sending') return
    const form = event.currentTarget
    const data = new FormData(form)
    const values = { name: fieldValue(data, 'name'), email: fieldValue(data, 'email'), company: fieldValue(data, 'company'), message: fieldValue(data, 'message') }
    const found = checkContactFields(values)
    setProblems(found)
    const first = (['name', 'email', 'company', 'message'] as const).find((field) => found[field] !== undefined)
    if (first !== undefined) {
      form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
      return
    }
    setStatus({ kind: 'sending' })
    const turnstileToken = await waitForToken(form)
    const body = { name: values.name, email: values.email, ...(values.company.trim() === '' ? {} : { company: values.company }), message: values.message, locale, turnstileToken }
    let failure: ContactFailure | null
    try {
      const response = await fetch(CONTACT_ENDPOINT, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const json: unknown = await response.json().catch(() => null)
      const tag = typeof json === 'object' && json !== null && 'error' in json && typeof json.error === 'string' ? json.error : undefined
      failure = response.ok ? null : contactFailureOf(tag)
    } catch {
      failure = 'unavailable'
    }
    if (failure === null) {
      turnstileRemove(widget.current)
      return setStatus({ kind: 'sent' })
    }
    turnstileReset(widget.current)
    setStatus({ kind: 'failed', failure })
  }

  if (status.kind === 'sent') {
    return (
      <div ref={result} tabIndex={-1} role="status" className="flex gap-3 rounded-lg bg-surface px-4 py-4 outline-none">
        <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-success" />
        <div className="min-w-0">
          <h2 className="font-heading text-lg font-semibold">{texts.sentTitle}</h2>
          <p className="mt-1 text-md text-text-2">{texts.sent}</p>
        </div>
      </div>
    )
  }

  const sending = status.kind === 'sending'
  return (
    <form method="post" action={CONTACT_ENDPOINT} noValidate={hydrated} onSubmit={(event) => void submit(event)} className="grid gap-5">
      <input type="hidden" name="locale" value={locale} />
      <Field label={texts.name} required error={problemText(texts, 'name', problems.name)}>
        <Input name="name" autoComplete="name" required maxLength={CONTACT_LIMITS.name} onInput={clear('name')} />
      </Field>
      <Field label={texts.email} required error={problemText(texts, 'email', problems.email)}>
        <Input name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required maxLength={CONTACT_LIMITS.email} onInput={clear('email')} />
      </Field>
      <Field label={texts.company} optionalLabel={texts.optional} error={problemText(texts, 'company', problems.company)}>
        <Input name="company" autoComplete="organization" maxLength={CONTACT_LIMITS.company} onInput={clear('company')} />
      </Field>
      <Field label={texts.message} required error={problemText(texts, 'message', problems.message)}>
        <Textarea name="message" rows={6} required maxLength={CONTACT_LIMITS.message} onInput={clear('message')} />
      </Field>
      {siteKey === null ? null : (
        <>
          <div
            ref={widget}
            className="cf-turnstile empty:hidden"
            data-sitekey={siteKey}
            data-action={CONTACT_TURNSTILE_ACTION}
            data-appearance="interaction-only"
            data-size="flexible"
            data-language={language}
            data-response-field-name="turnstileToken"
            // Turnstile may fill the container before hydration: its iframe is not a mismatch to report or patch.
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: '' }}
          />
          <script src={TURNSTILE_SCRIPT} async defer />
        </>
      )}
      <noscript>
        <p className="text-sm text-text-2">{texts.noScript}</p>
      </noscript>
      {status.kind === 'failed' ? (
        <div ref={result} tabIndex={-1} role="alert" className="flex gap-3 rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 outline-none">
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-danger" />
          <p className="min-w-0 text-md">{failureText(texts, status.failure)}</p>
        </div>
      ) : null}
      <div className="grid gap-3">
        <button
          type="submit"
          aria-busy={sending || undefined}
          className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-md font-medium text-on-accent hover:bg-accent-hover aria-busy:opacity-70 sm:w-auto sm:justify-self-start"
        >
          {sending ? texts.sending : texts.submit}
        </button>
        <p className="text-sm text-text-3">{texts.privacy}</p>
      </div>
    </form>
  )
}
