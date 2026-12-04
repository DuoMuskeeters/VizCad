import { assert, describe, it } from '@effect/vitest'
import { Effect, Option, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import * as schema from '../db/schema'
import { CaptchaFailed } from '../errors'
import { Db } from '../services/Db'
import { EmailOutbox } from '../services/Email'
import { programLayer, T0 } from '../testing/fixtures'
import {
  CONTACT_RECIPIENT_KEY,
  listContactMessages,
  MAX_EMAIL_ATTEMPTS,
  pruneContactMessages,
  RETRY_MIN_AGE_SECONDS,
  retryContactEmails,
  submitContactMessage,
} from './contact'
import { DAILY, HOURLY, runCron } from './cron'

const valid = {
  name: 'Ayşe Yılmaz',
  email: 'ayse@example.com',
  company: 'Acme Makina',
  message: 'Hello,\nwe would like a demo for 12 people.',
  locale: 'tr',
  turnstileToken: 'ok',
}
const visitor = { ip: '203.0.113.7' }

type Config = Parameters<typeof programLayer>[1]
const within = (config: Config = {}) => <A, E, R>(body: Effect.Effect<A, E, R>) =>
  TestClock.setTime(T0 * 1000).pipe(Effect.andThen(body), Effect.provide(programLayer(undefined, config)))

const messages = Db.use((db) => db.use((d) => d.select().from(schema.contactMessages).all()))
const outbox = EmailOutbox.use(Ref.get)
const setRecipient = (value: unknown) =>
  Db.use((db) =>
    db.use((d) =>
      d
        .insert(schema.siteSettings)
        .values({ key: CONTACT_RECIPIENT_KEY, value, updatedAt: new Date(T0 * 1000) })
        .onConflictDoUpdate({ target: schema.siteSettings.key, set: { value } }),
    ),
  )
const seedMessage = (id: string, createdAt: number, overrides: Partial<typeof schema.contactMessages.$inferInsert> = {}) =>
  Db.use((db) =>
    db.use((d) =>
      d.insert(schema.contactMessages).values({
        id, name: `N ${id}`, email: `${id}@example.com`, message: 'm', locale: 'en', createdAt: new Date(createdAt * 1000), ...overrides,
      }),
    ),
  )

describe('submitContactMessage', () => {
  it.effect('stores the message and emails the configured recipient with Reply-To the sender; no IP is stored', () =>
    within()(Effect.gen(function* () {
      const result = yield* submitContactMessage(valid, visitor)
      assert.isTrue(result.emailed)
      const [row, ...rest] = yield* messages
      assert.strictEqual(rest.length, 0)
      assert.deepStrictEqual(
        { name: row?.name, email: row?.email, company: row?.company, message: row?.message, locale: row?.locale, attempts: row?.emailAttempts },
        { name: valid.name, email: valid.email, company: valid.company, message: valid.message, locale: 'tr', attempts: 1 },
      )
      assert.strictEqual(row?.emailedAt?.getTime(), T0 * 1000)
      assert.notInclude(JSON.stringify(row), visitor.ip)
      const [mail] = yield* outbox
      assert.strictEqual(mail?.to, 'hello@vizcad.test')
      assert.strictEqual(mail?.replyTo, 'ayse@example.com')
      assert.strictEqual(mail?.subject, 'VizCad contact form: Ayşe Yılmaz')
      assert.isUndefined(mail?.html)
      assert.include(mail?.text, '> Hello,\n> we would like a demo for 12 people.')
      assert.include(mail?.text, 'Company: Acme Makina')
    })),
  )

  it.effect('trims fields; an empty company is stored as null', () =>
    within()(Effect.gen(function* () {
      yield* submitContactMessage({ ...valid, name: '  Ayşe  ', email: ' ayse@example.com ', company: '   ', message: '  hi  ' }, visitor)
      const [row] = yield* messages
      assert.deepStrictEqual([row?.name, row?.email, row?.company, row?.message], ['Ayşe', 'ayse@example.com', null, 'hi'])
      const { company: _omit, ...noCompany } = valid
      yield* submitContactMessage(noCompany, { ip: '203.0.113.8' })
      assert.strictEqual((yield* messages)[1]?.company, null)
    })),
  )

  it.effect('the contact.recipient site setting wins over CONTACT_RECIPIENT; a malformed setting falls back to it', () =>
    within()(Effect.gen(function* () {
      yield* setRecipient('team@viz-cad.test')
      yield* submitContactMessage(valid, visitor)
      yield* setRecipient('not an address\r\nBcc: x@y.z')
      yield* submitContactMessage(valid, visitor)
      assert.deepStrictEqual((yield* outbox).map((m) => m.to), ['team@viz-cad.test', 'hello@vizcad.test'])
    })),
  )

  it.effect('without any recipient the form is closed: ConfigError, nothing stored, nothing sent', () =>
    within({ contactRecipient: Option.none() })(Effect.gen(function* () {
      const error = yield* submitContactMessage(valid, visitor).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'ConfigError')
      assert.lengthOf(yield* messages, 0)
      assert.lengthOf(yield* outbox, 0)
    })),
  )

  it.effect('a failed or missing Turnstile token (no script ran) stores and sends nothing', () =>
    within()(Effect.gen(function* () {
      const error = yield* submitContactMessage({ ...valid, turnstileToken: 'fail' }, visitor).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'CaptchaFailed')
      const { turnstileToken: _omit, ...noToken } = valid
      for (const body of [noToken, { ...valid, turnstileToken: '' }]) {
        const missing = yield* submitContactMessage(body, visitor).pipe(Effect.flip)
        assert.deepStrictEqual(missing, new CaptchaFailed({ reason: 'missing-token' }))
      }
      assert.lengthOf(yield* messages, 0)
      assert.lengthOf(yield* outbox, 0)
    })),
  )

  it.effect('5 messages per IP per hour; the sixth is RateLimitExceeded before Turnstile; another IP still passes; an hour later it opens', () =>
    within()(Effect.gen(function* () {
      for (let i = 0; i < 5; i++) yield* submitContactMessage(valid, visitor)
      const error = yield* submitContactMessage({ ...valid, turnstileToken: 'fail' }, visitor).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'RateLimitExceeded')
      yield* submitContactMessage(valid, { ip: '198.51.100.1' })
      yield* TestClock.adjust('61 minutes')
      yield* submitContactMessage(valid, visitor)
      assert.lengthOf(yield* messages, 7)
    })),
  )

  it.effect('Schema rejects CR/LF and control characters in name and email, bad addresses, empty or oversized fields and unknown fields (ValidationError)', () =>
    within()(Effect.gen(function* () {
      const bad: ReadonlyArray<unknown> = [
        { ...valid, name: 'Eve\r\nBcc: victim@example.com' },
        { ...valid, name: 'Eve\nX' },
        { ...valid, email: 'eve@example.com\r\nBcc: victim@example.com' },
        { ...valid, email: 'Eve <eve@example.com>' },
        { ...valid, email: 'a\u0000b@example.com' },
        { ...valid, email: 'a\u0085b@example.com' },
        { ...valid, email: 'a\u2028b@example.com' },
        { ...valid, email: 'a\u007f@example.com' },
        { ...valid, email: 'no-at-sign' },
        { ...valid, company: 'Acme\nInc' },
        { ...valid, name: '   ' },
        { ...valid, message: '  ' },
        { ...valid, name: 'x'.repeat(81) },
        { ...valid, company: 'x'.repeat(121) },
        { ...valid, message: 'x'.repeat(4001) },
        { ...valid, locale: 'it' },
        { ...valid, ip: '1.2.3.4' },
        { ...valid, turnstileToken: 7 },
        'name=x',
      ]
      for (const body of bad) {
        const error = yield* submitContactMessage(body, visitor).pipe(Effect.flip)
        assert.strictEqual(error._tag, 'ValidationError', JSON.stringify(body).slice(0, 80))
      }
      assert.lengthOf(yield* messages, 0)
      // The limits themselves pass, and a message keeps its line breaks.
      yield* submitContactMessage({ ...valid, name: 'x'.repeat(80), company: 'y'.repeat(120), message: `${'z'.repeat(3990)}\n\nthanks` }, visitor)
      assert.lengthOf(yield* messages, 1)
    })),
  )

  it.effect('an email failure still stores the message and answers success; the row waits for the cron', () =>
    within({ contactRecipient: Option.some('inbox@fail.test') })(Effect.gen(function* () {
      const result = yield* submitContactMessage(valid, visitor)
      assert.isFalse(result.emailed)
      const [row] = yield* messages
      assert.strictEqual(row?.emailedAt, null)
      assert.strictEqual(row?.emailAttempts, 1)
    })),
  )
})

describe('retryContactEmails (hourly cron)', () => {
  it.effect('retries an unsent message only after it is 5 minutes old, and marks it sent', () =>
    within()(Effect.gen(function* () {
      yield* seedMessage('a', T0, { emailAttempts: 1 })
      assert.deepStrictEqual(yield* retryContactEmails(), { sent: 0, failed: 0 })
      yield* TestClock.adjust(`${RETRY_MIN_AGE_SECONDS} seconds`)
      assert.deepStrictEqual(yield* retryContactEmails(), { sent: 1, failed: 0 })
      const [row] = yield* messages
      assert.strictEqual(row?.emailAttempts, 2)
      assert.strictEqual(row?.emailedAt?.getTime(), (T0 + RETRY_MIN_AGE_SECONDS) * 1000)
      assert.deepStrictEqual(yield* retryContactEmails(), { sent: 0, failed: 0 })
      assert.lengthOf(yield* outbox, 1)
    })),
  )

  it.effect('stops after 5 attempts in all; the admin list counts it as failed', () =>
    within({ contactRecipient: Option.some('inbox@fail.test') })(Effect.gen(function* () {
      yield* submitContactMessage(valid, visitor)
      yield* TestClock.adjust('1 hour')
      for (let i = 0; i < 6; i++) yield* retryContactEmails()
      const [row] = yield* messages
      assert.strictEqual(row?.emailAttempts, MAX_EMAIL_ATTEMPTS)
      assert.strictEqual(row?.emailedAt, null)
      const list = yield* listContactMessages({ page: 1 })
      assert.deepStrictEqual({ total: list.total, failed: list.failed, pending: list.pending }, { total: 1, failed: 1, pending: 0 })
    })),
  )

  it.effect('at most 5 per run, oldest first; sent and out-of-attempts rows are skipped', () =>
    within()(Effect.gen(function* () {
      for (let i = 0; i < 7; i++) yield* seedMessage(`m${i}`, T0 - 3600 + i)
      yield* seedMessage('sent', T0 - 7200, { emailedAt: new Date((T0 - 7200) * 1000), emailAttempts: 1 })
      yield* seedMessage('dead', T0 - 7200, { emailAttempts: MAX_EMAIL_ATTEMPTS })
      assert.deepStrictEqual(yield* retryContactEmails(), { sent: 5, failed: 0 })
      assert.deepStrictEqual((yield* outbox).map((m) => m.replyTo), ['m0', 'm1', 'm2', 'm3', 'm4'].map((id) => `${id}@example.com`))
      assert.deepStrictEqual(yield* retryContactEmails(), { sent: 2, failed: 0 })
    })),
  )

  it.effect('without a recipient it skips and counts no attempt', () =>
    within({ contactRecipient: Option.none() })(Effect.gen(function* () {
      yield* seedMessage('a', T0 - 3600, { emailAttempts: 1 })
      assert.deepStrictEqual(yield* retryContactEmails(), { skipped: 'no-recipient', sent: 0, failed: 0 })
      assert.strictEqual((yield* messages)[0]?.emailAttempts, 1)
    })),
  )

  it.effect('runs in the hourly cron', () =>
    within()(Effect.gen(function* () {
      yield* seedMessage('a', T0 - 3600)
      yield* runCron(HOURLY)
      assert.notStrictEqual((yield* messages)[0]?.emailedAt, null)
    })),
  )
})

describe('pruneContactMessages (daily cron)', () => {
  it.effect('deletes messages older than 365 days and keeps a 364-day-old one', () =>
    within()(Effect.gen(function* () {
      yield* seedMessage('old', T0 - 366 * 86400)
      yield* seedMessage('edge', T0 - 365 * 86400 - 1)
      yield* seedMessage('keep', T0 - 364 * 86400)
      assert.deepStrictEqual(yield* pruneContactMessages(), { deleted: 2 })
      assert.deepStrictEqual((yield* messages).map((m) => m.id), ['keep'])
    })),
  )

  it.effect('runs in the daily cron', () =>
    within()(Effect.gen(function* () {
      yield* seedMessage('old', T0 - 400 * 86400)
      yield* runCron(DAILY)
      assert.lengthOf(yield* messages, 0)
    })),
  )
})

describe('listContactMessages', () => {
  it.effect('newest first, paged by 50, with total, failed and pending counts', () =>
    within()(Effect.gen(function* () {
      for (let i = 0; i < 52; i++) yield* seedMessage(`m${String(i).padStart(2, '0')}`, T0 - 1000 + i, { emailedAt: new Date(T0 * 1000), emailAttempts: 1 })
      yield* seedMessage('pending', T0 - 5000, { emailAttempts: 2 })
      const first = yield* listContactMessages({ page: 1 })
      assert.deepStrictEqual({ total: first.total, failed: first.failed, pending: first.pending, size: first.rows.length }, { total: 53, failed: 0, pending: 1, size: 50 })
      assert.strictEqual(first.rows[0]?.id, 'm51')
      assert.strictEqual(first.rows[0]?.createdAt, T0 - 1000 + 51)
      const second = yield* listContactMessages({ page: 2 })
      assert.deepStrictEqual(second.rows.map((r) => r.id), ['m01', 'm00', 'pending'])
    })),
  )
})
