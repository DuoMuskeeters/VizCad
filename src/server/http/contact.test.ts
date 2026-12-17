import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Option, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import * as schema from '../db/schema'
import * as AppConfig from '../services/AppConfig'
import { Db } from '../services/Db'
import * as DbMemory from '../services/Db.memory'
import * as Email from '../services/Email'
import * as RateLimit from '../services/RateLimit'
import * as Turnstile from '../services/Turnstile'
import { T0 } from '../testing/fixtures'
import { CONTACT_BODY_BYTES, type ContactServices, contactResponse } from './contact'

const ORIGIN = 'https://vizcad.test'
const meta = { requestId: 'ray-1' }
const valid = { name: 'Ada', email: 'ada@example.com', company: 'Acme', message: 'Hello there', locale: 'en', turnstileToken: 'ok' }

const headers = (type: string, extra: Record<string, string> = {}) => ({
  'content-type': type, origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9', 'cf-ray': 'ray-1', ...extra,
})
const json = (body: unknown, extra: Record<string, string> = {}, method = 'POST') =>
  new Request(`${ORIGIN}/api/contact`, { method, headers: headers('application/json', extra), ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) })
const form = (fields: Record<string, string>, extra: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/contact`, { method: 'POST', headers: headers('application/x-www-form-urlencoded', extra), body: new URLSearchParams(fields).toString() })

const layer = (config: Partial<AppConfig.AppConfig['Service']>) =>
  Layer.mergeAll(DbMemory.memory, RateLimit.memory, Turnstile.memory, Email.memory).pipe(Layer.provideMerge(AppConfig.memory(config)))

const call = (request: Request) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<ContactServices>()
    const response = yield* contactResponse(request, Layer.succeedContext(context), meta)
    const text = yield* Effect.promise(() => response.text())
    return { status: response.status, text, headers: response.headers }
  })

const run = <A, E, R>(body: Effect.Effect<A, E, R>, config: Partial<AppConfig.AppConfig['Service']> = {}) =>
  TestClock.setTime(T0 * 1000).pipe(Effect.andThen(body), Effect.provide(layer(config)))

const stored = Db.use((db) => db.use((d) => d.select().from(schema.contactMessages).all()))
const outbox = Email.EmailOutbox.use(Ref.get)

describe('POST /api/contact (JSON, the page script)', () => {
  it.effect('stores, emails and answers { ok: true } without caching', () =>
    run(Effect.gen(function* () {
      const response = yield* call(json(valid))
      assert.strictEqual(response.status, 200)
      assert.deepStrictEqual(JSON.parse(response.text), { ok: true })
      assert.strictEqual(response.headers.get('cache-control'), 'private, no-store')
      assert.lengthOf(yield* stored, 1)
      assert.lengthOf(yield* outbox, 1)
    })),
  )

  it.effect('CSRF: GET, a foreign or missing Origin, a cross-site fetch and other content types are 403; nothing stored', () =>
    run(Effect.gen(function* () {
      const rejected = [
        json(valid, {}, 'GET'),
        json(valid, { origin: 'https://evil.test' }),
        new Request(`${ORIGIN}/api/contact`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(valid) }),
        json(valid, { 'sec-fetch-site': 'cross-site' }),
        new Request(`${ORIGIN}/api/contact`, { method: 'POST', headers: headers('text/plain'), body: JSON.stringify(valid) }),
        new Request(`${ORIGIN}/api/contact`, { method: 'POST', headers: headers('multipart/form-data; boundary=x'), body: '--x--' }),
        form({ ...valid }, { origin: 'https://evil.test' }),
      ]
      for (const request of rejected) {
        const response = yield* call(request)
        assert.strictEqual(response.status, 403)
        assert.strictEqual(JSON.parse(response.text).error, 'CsrfRejected')
      }
      assert.lengthOf(yield* stored, 0)
    })),
  )

  it.effect('maps failures to status: 400 invalid, 403 captcha, 429 with retry-after, 413 oversized, 500 closed form', () =>
    run(Effect.gen(function* () {
      assert.strictEqual((yield* call(json({ ...valid, name: 'A\r\nBcc: x@y.z' }))).status, 400)
      assert.strictEqual((yield* call(json({ ...valid, turnstileToken: 'fail' }))).status, 403)
      assert.strictEqual((yield* call(json({ ...valid, message: 'x'.repeat(CONTACT_BODY_BYTES) }))).status, 413)
      // The captcha failure counted; validation and the oversized body did not (both fail before the rate limit).
      for (let i = 0; i < 4; i++) assert.strictEqual((yield* call(json(valid))).status, 200)
      const limited = yield* call(json(valid))
      assert.strictEqual(limited.status, 429)
      assert.isNotNull(limited.headers.get('retry-after'))
    })),
  )

  it.effect('without a recipient the form answers 500 ConfigError', () =>
    run(Effect.gen(function* () {
      const response = yield* call(json(valid))
      assert.strictEqual(response.status, 500)
      assert.strictEqual(JSON.parse(response.text).error, 'ConfigError')
    }), { contactRecipient: Option.none() }),
  )
})

describe('POST /api/contact (plain form, no JS)', () => {
  it.effect('success is a 303 to the sent page in the form locale; an empty company is stored as null', () =>
    run(Effect.gen(function* () {
      const response = yield* call(form({ ...valid, company: '', locale: 'tr' }))
      assert.strictEqual(response.status, 303)
      assert.strictEqual(response.headers.get('location'), '/tr/contact/sent')
      assert.strictEqual(response.headers.get('cache-control'), 'no-store')
      const [row] = yield* stored
      assert.deepStrictEqual([row?.locale, row?.company], ['tr', null])
      const en = yield* call(form(valid))
      assert.strictEqual(en.headers.get('location'), '/contact/sent')
    })),
  )

  it.effect('textarea CRLF line breaks count as one character, like maxlength and JSON mode', () =>
    run(Effect.gen(function* () {
      const message = `${'x'.repeat(1999)}\r\n${'y'.repeat(2000)}`
      const response = yield* call(form({ ...valid, message }))
      assert.strictEqual(response.headers.get('location'), '/contact/sent')
      const [row] = yield* stored
      assert.strictEqual(row?.message, `${'x'.repeat(1999)}\n${'y'.repeat(2000)}`)
    })),
  )

  it.effect('failures are a 303 to the failed page with the reason; no token (no script ran) is a captcha failure', () =>
    run(Effect.gen(function* () {
      const { turnstileToken: _omit, ...noToken } = valid
      const cases: ReadonlyArray<readonly [Record<string, string>, string]> = [
        [{ ...valid, locale: 'de', email: 'nope' }, '/de/contact/failed?reason=invalid'],
        [{ ...noToken, locale: 'fr' }, '/fr/contact/failed?reason=captcha'],
        [{ ...valid, turnstileToken: 'fail' }, '/contact/failed?reason=captcha'],
        [{ ...valid, locale: 'xx' }, '/contact/failed?reason=invalid'],
      ]
      for (const [fields, location] of cases) {
        const response = yield* call(form(fields))
        assert.strictEqual(response.status, 303)
        assert.strictEqual(response.headers.get('location'), location)
      }
      for (let i = 0; i < 3; i++) yield* call(form(valid))
      const limited = yield* call(form({ ...valid, locale: 'es' }))
      assert.strictEqual(limited.headers.get('location'), '/es/contact/failed?reason=rate')
      assert.lengthOf(yield* stored, 3)
    })),
  )

  it.effect('an oversized form body and a closed form redirect too', () =>
    Effect.gen(function* () {
      const big = yield* call(form({ ...valid, message: 'x'.repeat(CONTACT_BODY_BYTES) })).pipe(Effect.provide(layer({})))
      assert.strictEqual(big.headers.get('location'), '/contact/failed?reason=invalid')
      const closed = yield* call(form({ ...valid, locale: 'tr' })).pipe(Effect.provide(layer({ contactRecipient: Option.none() })))
      assert.strictEqual(closed.headers.get('location'), '/tr/contact/failed?reason=unavailable')
    }),
  )
})
