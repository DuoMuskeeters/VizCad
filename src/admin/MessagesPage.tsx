import { useCallback, useEffect, useState } from 'react'
import { Inbox, RefreshCw } from 'lucide-react'
import { Badge } from '#/components/ui/Badge'
import { Button } from '#/components/ui/Button'
import { EmptyState } from '#/components/ui/EmptyState'
import { InlineAlert, Notice } from '#/components/ui/Notice'
import { PageHeader } from '#/components/ui/PageHeader'
import { Skeleton } from '#/components/ui/Skeleton'
import { cmsCall, type CmsFailure } from './api'
import { failureText } from './failures'
import { messagesText } from './messagesText'
import { useAdminText } from './text'

/** `listContactMessages` (server/programs/contact.ts). */
interface MessageRow {
  readonly id: string
  readonly name: string
  readonly email: string
  readonly company: string | null
  readonly message: string
  readonly locale: string
  readonly createdAt: number
  readonly emailedAt: number | null
  readonly emailAttempts: number
}

interface MessageList {
  readonly total: number
  readonly failed: number
  readonly pending: number
  readonly pageSize: number
  readonly rows: ReadonlyArray<MessageRow>
}

type Load = { readonly status: 'loading' } | { readonly status: 'error'; readonly failure: CmsFailure } | { readonly status: 'ready'; readonly list: MessageList }

/** Must match MAX_EMAIL_ATTEMPTS in server/programs/contact.ts. */
const MAX_ATTEMPTS = 5

/** The address percent-encoded, so a `?` or `&` in it cannot add headers (cc, bcc, body) to the mail. */
const mailto = (email: string) => `mailto:${encodeURIComponent(email)}`

const time = (seconds: number, locale: string) => new Date(seconds * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * `/admin/cms/messages` (docs/12 §3.1, 6d-2): contact form messages, newest first, with their delivery state. A message
 * the email could not deliver is still here, so nothing is lost; the reply link opens the admin's mail client.
 */
export const MessagesPage = () => {
  const { text, locale } = useAdminText()
  const m = messagesText(locale)
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoad({ status: 'loading' })
    void cmsCall<MessageList>('listContactMessages', { page }).then((result) => {
      if (!cancelled) setLoad(result.ok ? { status: 'ready', list: result.data } : { status: 'error', failure: result })
    })
    return () => {
      cancelled = true
    }
  }, [page, attempt])

  if (load.status === 'loading')
    return (
      <div className="grid gap-3" aria-busy="true">
        <span className="sr-only">{text.gate.loading}</span>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    )
  if (load.status === 'error') return <InlineAlert title={failureText(text, load.failure)} action={<Button onClick={reload}>{text.gate.retry}</Button>} />

  const { list } = load
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize))
  return (
    <>
      <PageHeader
        title={m.title}
        subtitle={m.counts(list.total, list.failed, list.pending)}
        actions={
          <Button onClick={reload}>
            <RefreshCw aria-hidden className="size-4" />
            {m.refresh}
          </Button>
        }
      />
      {list.failed > 0 ? <Notice tone="warn" className="mb-4">{m.failedNote(list.failed)}</Notice> : null}
      {list.rows.length === 0 ? (
        <EmptyState icon={<Inbox />} title={m.empty} note={m.retention} />
      ) : (
        <div className="grid gap-3">
          <ul className="grid gap-3">
            {list.rows.map((row) => {
              const failed = row.emailedAt === null && row.emailAttempts >= MAX_ATTEMPTS
              return (
                <li key={row.id} className="grid gap-2 rounded-lg border border-line px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-medium text-text">{row.name}</span>
                    <a href={mailto(row.email)} className="break-all text-md text-accent underline-offset-2 hover:underline">
                      {row.email}
                    </a>
                    <span className="ml-auto text-sm text-text-3">{time(row.createdAt, locale)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm text-text-2">
                    {row.company === null ? null : (
                      <span>
                        {m.company}: {row.company}
                      </span>
                    )}
                    <span>
                      {m.language}: {row.locale}
                    </span>
                    {row.emailedAt !== null ? (
                      <Badge>{m.delivered}</Badge>
                    ) : (
                      <Badge tone="warn">
                        {failed ? m.failed : m.waiting} · {m.attempts(row.emailAttempts)}
                      </Badge>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap break-words text-md text-text">{row.message}</p>
                  <div>
                    <Button asChild>
                      <a href={mailto(row.email)}>{m.reply}</a>
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
          {pages > 1 ? (
            <nav aria-label={m.page(page, pages)} className="flex flex-wrap items-center gap-2">
              <Button onClick={() => setPage((p) => p - 1)} {...(page <= 1 ? { disabled: true } : {})}>
                {m.newer}
              </Button>
              <span className="text-sm text-text-3">{m.page(page, pages)}</span>
              <Button onClick={() => setPage((p) => p + 1)} {...(page >= pages ? { disabled: true } : {})}>
                {m.older}
              </Button>
            </nav>
          ) : null}
          <p className="text-sm text-text-3">{m.retention}</p>
        </div>
      )}
    </>
  )
}
