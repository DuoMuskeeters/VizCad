import { and, asc, count, desc, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm'
import { Effect, Option, Schema } from 'effect'
import { LOCALES } from '#/i18n/locales'
import { CONTACT_LIMITS, CONTACT_TURNSTILE_ACTION, EMAIL_PATTERN, SINGLE_LINE } from '#/shared/contact'
import * as schema from '../db/schema'
import { type ContactMail, contactEmail } from '../emails/contact'
import { CaptchaFailed, ConfigError, ValidationError } from '../errors'
import { AppConfig } from '../services/AppConfig'
import { Db } from '../services/Db'
import { Email } from '../services/Email'
import { RateLimit } from '../services/RateLimit'
import { Turnstile } from '../services/Turnstile'
import { fromUnixSeconds, toUnixSeconds } from '../time'
import { isolated } from './batch'
import { newUlid, nowSeconds } from './ids'

/** Delivery attempts per message: the submit itself plus cron retries. Past this the message stays unsent (docs/12 §3.1). */
export const MAX_EMAIL_ATTEMPTS = 5
/** Messages the hourly cron retries per run. */
const RETRY_BATCH = 5
/** The cron leaves fresh rows alone, so it never races the submit request's own send. */
export const RETRY_MIN_AGE_SECONDS = 5 * 60
/** Messages are deleted after this many days (docs/12 §1.3, the daily cron). */
const CONTACT_RETENTION_DAYS = 365
/** Site setting key of the recipient (docs/12 §1.3 `site_settings`). */
export const CONTACT_RECIPIENT_KEY = 'contact.recipient'

const DAY = 86_400

const EmailAddress = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(CONTACT_LIMITS.email), Schema.isPattern(EMAIL_PATTERN))
const Line = (max: number) => Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(max), Schema.isPattern(SINGLE_LINE))

/**
 * `POST /api/contact` body (JSON, or the plain form's fields). Name and email can never carry CR/LF: email becomes the
 * `Reply-To` header and name sits in the subject. An empty company is absent. Unknown fields are refused.
 */
const ContactSubmission = Schema.Struct({
  name: Line(CONTACT_LIMITS.name),
  email: EmailAddress,
  company: Schema.optional(Schema.Trim.check(Schema.isMaxLength(CONTACT_LIMITS.company), Schema.isPattern(SINGLE_LINE))),
  message: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(CONTACT_LIMITS.message)),
  locale: Schema.Literals(LOCALES),
  /** Absent when the visitor's browser ran no script (the widget writes it): that is a failed check, not a bad body. */
  turnstileToken: Schema.optional(Schema.String.check(Schema.isMaxLength(2048))),
})
type ContactSubmission = typeof ContactSubmission.Type

export interface ContactVisitor {
  /** `cf-connecting-ip`: the per-IP rate limit and Turnstile's `remoteip`. Never stored. */
  readonly ip: string | null
}

/**
 * Where messages go: the `contact.recipient` site setting (admin, docs/12 §9 "Ayarlar"), else `CONTACT_RECIPIENT`.
 * A malformed setting counts as unset. Neither: the form is closed (ConfigError).
 */
export const contactRecipient = Effect.gen(function* () {
  const db = yield* Db
  const rows = yield* db.use((d) =>
    d.select({ value: schema.siteSettings.value }).from(schema.siteSettings).where(eq(schema.siteSettings.key, CONTACT_RECIPIENT_KEY)).limit(1),
  )
  const setting = rows[0] === undefined ? Option.none<string>() : Schema.decodeUnknownOption(EmailAddress)(rows[0].value)
  if (Option.isSome(setting)) return setting.value
  const { contactRecipient: fallback } = yield* AppConfig
  if (Option.isSome(fallback)) return fallback.value
  return yield* new ConfigError({ message: 'contact recipient is not configured' })
})

/**
 * Sends one stored message and records the attempt. Never fails on the send: an EmailError is logged by tag and the row
 * stays unsent for the cron (`emailAttempts` + 1). A failed bookkeeping write after a successful send is logged too: the
 * visitor's message is already stored and delivered, so the request must not fail (the cron may then send it twice).
 */
const deliver = (recipient: string, mail: ContactMail) =>
  Effect.gen(function* () {
    const db = yield* Db
    const email = yield* Email
    const sent = yield* email.send(contactEmail(recipient, mail)).pipe(
      Effect.as(true),
      Effect.catchTag('EmailError', () => Effect.logWarning('contact email failed').pipe(Effect.annotateLogs({ error: 'EmailError' }), Effect.as(false))),
    )
    const now = yield* nowSeconds
    yield* db
      .use((d) =>
        d
          .update(schema.contactMessages)
          .set({ emailAttempts: sql`${schema.contactMessages.emailAttempts} + 1`, ...(sent ? { emailedAt: fromUnixSeconds(now) } : {}) })
          .where(eq(schema.contactMessages.id, mail.id)),
      )
      .pipe(Effect.catchTag('DbError', () => Effect.logError('contact attempt not recorded').pipe(Effect.annotateLogs({ error: 'DbError' }))))
    return sent
  })

/**
 * The public contact form (docs/12 §3.1): validate → rate limit (5 per IP per hour) → recipient → Turnstile → store →
 * email. The message is stored before the send, so a mail outage loses nothing: the visitor gets a success, the row
 * keeps `emailedAt` empty and the hourly cron retries it. No IP or user agent is stored.
 */
export const submitContactMessage = Effect.fn('submitContactMessage')(function* (body: unknown, visitor: ContactVisitor) {
  const input = yield* Schema.decodeUnknownEffect(ContactSubmission)(body, { onExcessProperty: 'error' }).pipe(
    Effect.mapError(() => new ValidationError({ message: 'invalid contact message' })),
  )
  yield* (yield* RateLimit).hit({ action: 'contact', ip: visitor.ip })
  const recipient = yield* contactRecipient
  const token = input.turnstileToken ?? ''
  if (token === '') return yield* new CaptchaFailed({ reason: 'missing-token' })
  yield* (yield* Turnstile).verify({ token, action: CONTACT_TURNSTILE_ACTION, ip: visitor.ip })
  const db = yield* Db
  const id = yield* newUlid
  const createdAt = fromUnixSeconds(yield* nowSeconds)
  const company = input.company === undefined || input.company === '' ? null : input.company
  const mail: ContactMail = { id, name: input.name, email: input.email, company, message: input.message, locale: input.locale, createdAt }
  yield* db.use((d) =>
    d.insert(schema.contactMessages).values({ id, name: mail.name, email: mail.email, company, message: mail.message, locale: input.locale, createdAt }),
  )
  const emailed = yield* deliver(recipient, mail)
  return { id, emailed }
})

/**
 * Hourly cron: retries unsent messages, oldest first, at most `RETRY_BATCH` per run and `MAX_EMAIL_ATTEMPTS` per
 * message. Rows younger than `RETRY_MIN_AGE_SECONDS` wait (their submit may still be sending). Without a recipient the
 * job skips and counts nothing against the messages.
 */
export const retryContactEmails = Effect.fn('retryContactEmails')(function* () {
  const db = yield* Db
  const now = yield* nowSeconds
  const due = and(
    isNull(schema.contactMessages.emailedAt),
    lt(schema.contactMessages.emailAttempts, MAX_EMAIL_ATTEMPTS),
    lte(schema.contactMessages.createdAt, fromUnixSeconds(now - RETRY_MIN_AGE_SECONDS)),
  )
  const rows = yield* db.use((d) => d.select().from(schema.contactMessages).where(due).orderBy(asc(schema.contactMessages.createdAt)).limit(RETRY_BATCH))
  if (rows.length === 0) return { sent: 0, failed: 0 }
  const recipient = yield* contactRecipient.pipe(Effect.catchTag('ConfigError', () => Effect.succeed(null)))
  if (recipient === null) return { skipped: 'no-recipient', sent: 0, failed: 0 }
  let sent = 0
  for (const row of rows) if ((yield* isolated('contact.retry', row.id, deliver(recipient, row))) === true) sent++
  return { sent, failed: rows.length - sent }
})

/** Daily cron: deletes messages older than `CONTACT_RETENTION_DAYS` (docs/12 §1.3, the privacy policy's retention). */
export const pruneContactMessages = Effect.fn('pruneContactMessages')(function* () {
  const db = yield* Db
  const now = yield* nowSeconds
  const deleted = yield* db.use((d) =>
    d
      .delete(schema.contactMessages)
      .where(lt(schema.contactMessages.createdAt, fromUnixSeconds(now - CONTACT_RETENTION_DAYS * DAY)))
      .returning({ id: schema.contactMessages.id }),
  )
  return { deleted: deleted.length }
})

const CONTACT_PAGE_SIZE = 50

/**
 * Admin list (`/admin/cms/messages`): newest first, `CONTACT_PAGE_SIZE` per page, with the counts the settings screen
 * shows ("N messages could not be delivered"). `failed` = out of attempts, `pending` = waiting for a retry.
 */
export const listContactMessages = Effect.fn('listContactMessages')(function* (input: { readonly page: number }) {
  const db = yield* Db
  const m = schema.contactMessages
  const [rows, totals, failed, pending] = yield* db.use((d) =>
    d.batch([
      d.select().from(m).orderBy(desc(m.createdAt), desc(m.id)).limit(CONTACT_PAGE_SIZE).offset((input.page - 1) * CONTACT_PAGE_SIZE),
      d.select({ n: count() }).from(m),
      d.select({ n: count() }).from(m).where(and(isNull(m.emailedAt), gte(m.emailAttempts, MAX_EMAIL_ATTEMPTS))),
      d.select({ n: count() }).from(m).where(and(isNull(m.emailedAt), lt(m.emailAttempts, MAX_EMAIL_ATTEMPTS))),
    ]),
  )
  return {
    total: totals[0]?.n ?? 0,
    failed: failed[0]?.n ?? 0,
    pending: pending[0]?.n ?? 0,
    pageSize: CONTACT_PAGE_SIZE,
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      company: r.company,
      message: r.message,
      locale: r.locale,
      createdAt: toUnixSeconds(r.createdAt),
      emailedAt: r.emailedAt === null ? null : toUnixSeconds(r.emailedAt),
      emailAttempts: r.emailAttempts,
    })),
  }
})
