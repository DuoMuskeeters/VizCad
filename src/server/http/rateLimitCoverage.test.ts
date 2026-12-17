import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { TestClock } from 'effect/testing'
import * as AppConfig from '../services/AppConfig'
import { Auth } from '../services/Auth'
import * as AuthMemory from '../services/Auth'
import { Db } from '../services/Db'
import * as DbMemory from '../services/Db.memory'
import * as Email from '../services/Email'
import { defaultPlan } from '../services/Entitlements'
import * as Entitlements from '../services/Entitlements'
import { RateLimit } from '../services/RateLimit'
import * as RateLimitMemory from '../services/RateLimit'
import { Storage } from '../services/Storage'
import * as StorageMemory from '../services/Storage'
import { Turnstile } from '../services/Turnstile'
import * as TurnstileTest from '../services/Turnstile'
import { T0 } from '../testing/fixtures'
import { GET_ROUTES, IDENTITY_BASE_PATH, type IdentityAction, POST_ROUTES } from './authAllowlist'
import { identityProgram } from './auth'
import { contactProgram } from './contact'
import { LINK_ROUTES, shareProgram } from './share'

/**
 * Review 2026-12-07 S-F5: every unauthenticated endpoint counts a rate-limit hit before it touches D1, R2, Turnstile or
 * the auth SDK. The share and identity routes come from their routing tables, so a new public route fails here until it
 * is limited (or exempted below, with the reason).
 */
const IDENTITY_EXEMPT: Partial<Record<IdentityAction, string>> = {
  signOut: 'ends the caller\'s own session only',
  getSession: 'answered from the signed cookie on every app load; a forged cookie never reaches D1',
  googleCallback: 'only completes a flow whose state cookie this browser got from signInSocial (limited)',
  verifyEmail: 'a signed JWT, checked before any lookup',
  resetPasswordToken: 'redirects to the reset page; the token is checked by resetPassword (limited)',
}

const ORIGIN = 'https://vizcad.test'
const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345'
const base = { 'sec-fetch-site': 'same-origin', 'cf-ray': 'ray-1', 'cf-connecting-ip': '198.51.100.5', origin: ORIGIN }
const get = (path: string) => new Request(`${ORIGIN}${path}`, { headers: base })
const post = (path: string, body: unknown) =>
  new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { ...base, 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** The in-memory layers, each call recorded in `events` in order (`hit` for RateLimit, the service name otherwise). */
const spied = (events: Array<string>) => {
  const note = (event: string) => Effect.sync(() => void events.push(event))
  const db = Layer.effect(Db, Effect.gen(function* () {
    const real = yield* Db
    return Db.of({ use: (query) => note('db').pipe(Effect.andThen(real.use(query))) })
  })).pipe(Layer.provide(DbMemory.memory))
  const storage = Layer.effect(Storage, Effect.gen(function* () {
    const real = yield* Storage
    return Storage.of({
      head: (key) => note('storage').pipe(Effect.andThen(real.head(key))),
      get: (key, options) => note('storage').pipe(Effect.andThen(real.get(key, options))),
      getRange: (key, range) => note('storage').pipe(Effect.andThen(real.getRange(key, range))),
      put: (key, body, options) => note('storage').pipe(Effect.andThen(real.put(key, body, options))),
      delete: (keys) => note('storage').pipe(Effect.andThen(real.delete(keys))),
      presignUpload: (key, options) => note('storage').pipe(Effect.andThen(real.presignUpload(key, options))),
      presignDownload: (key, options) => note('storage').pipe(Effect.andThen(real.presignDownload(key, options))),
    })
  })).pipe(Layer.provide(StorageMemory.memory))
  const rateLimit = Layer.effect(RateLimit, Effect.gen(function* () {
    const real = yield* RateLimit
    return RateLimit.of({ hit: (input) => note('hit').pipe(Effect.andThen(real.hit(input))) })
  })).pipe(Layer.provide(RateLimitMemory.memory))
  const turnstile = Layer.effect(Turnstile, Effect.gen(function* () {
    const real = yield* Turnstile
    return Turnstile.of({ verify: (request) => note('turnstile').pipe(Effect.andThen(real.verify(request))) })
  })).pipe(Layer.provide(TurnstileTest.memory))
  const auth = Layer.effect(Auth, Effect.gen(function* () {
    const real = yield* Auth
    return Auth.of({
      ...real,
      handleIdentityRequest: (request) => note('auth').pipe(Effect.andThen(real.handleIdentityRequest(request))),
      readSession: (headers) => note('auth').pipe(Effect.andThen(real.readSession(headers))),
    })
  })).pipe(Layer.provide(AuthMemory.memory))
  return Layer.mergeAll(db, storage, rateLimit, turnstile, auth, Email.memory, Entitlements.memory(defaultPlan)).pipe(Layer.provideMerge(AppConfig.memory({})))
}

/** Runs `program` and returns what it called, in order; its own success or failure does not matter here. */
const eventsOf = <A, E, R>(program: (events: Array<string>) => Effect.Effect<A, E, R>) => {
  const events: Array<string> = []
  return TestClock.setTime(T0 * 1000).pipe(
    Effect.andThen(Effect.exit(program(events))),
    Effect.as(events),
    Effect.provide(spied(events)),
  )
}

/** The first call is a rate-limit hit: nothing reached D1, R2, Turnstile or the SDK before it. */
const limitedFirst = (events: ReadonlyArray<string>, route: string) => {
  assert.isAbove(events.length, 0, `${route}: made no call at all (the test request did not reach the program)`)
  assert.strictEqual(events[0], 'hit', `${route}: ${events.join(' → ')}`)
}

describe('every public endpoint is rate limited before any I/O', () => {
  for (const name of LINK_ROUTES.get) {
    it.effect(`GET /s/{token}/${name}`, () =>
      Effect.gen(function* () {
        limitedFirst(yield* eventsOf(() => shareProgram(get(`/s/${TOKEN}/${name}`))), name)
      }))
  }

  for (const name of LINK_ROUTES.post) {
    it.effect(`POST /api/s/${name}`, () =>
      Effect.gen(function* () {
        limitedFirst(yield* eventsOf(() => shareProgram(post(`/api/s/${name}`, name === 'password' ? { token: TOKEN, password: 'pw' } : { token: TOKEN }))), name)
      }))
  }

  it.effect('POST /api/contact', () =>
    Effect.gen(function* () {
      const body = { name: 'Ada', email: 'ada@example.com', company: 'Acme', message: 'Hello there', locale: 'en', turnstileToken: 'ok' }
      limitedFirst(yield* eventsOf(() => contactProgram(post('/api/contact', body), { requestId: 'ray-1' })), 'contact')
    }))

  const identity = [
    ...Object.entries(POST_ROUTES).map(([path, action]) => ({
      action,
      request: () => post(`${IDENTITY_BASE_PATH}${path}`, action === 'signInSocial' ? { provider: 'google' } : { email: 'ada@example.com', password: 'correct-horse', name: 'Ada', token: 't', newPassword: 'x' }),
    })),
    ...Object.entries(GET_ROUTES).map(([path, action]) => ({ action, request: () => get(`${IDENTITY_BASE_PATH}${path}`) })),
  ]
  for (const { action, request } of identity) {
    if (IDENTITY_EXEMPT[action] !== undefined) continue
    it.effect(`identity ${action}`, () =>
      Effect.gen(function* () {
        const r = request()
        // Sign-up needs its Turnstile header to reach the target counter; the IP counter must still come first.
        if (action === 'signUp') r.headers.set('x-turnstile-token', 'ok')
        limitedFirst(yield* eventsOf(() => identityProgram(r)), action)
      }))
  }

  it('every exemption names a route that still exists', () => {
    const actions = new Set<string>([...Object.values(POST_ROUTES), ...Object.values(GET_ROUTES), 'resetPasswordToken'])
    for (const action of Object.keys(IDENTITY_EXEMPT)) assert.isTrue(actions.has(action), action)
  })
})
