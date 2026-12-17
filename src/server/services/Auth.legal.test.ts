import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { allowErrorLogs } from '#/test/logs'
import { openMemoryD1, type MemoryD1 } from '../testing/memoryD1'
import * as AppConfig from './AppConfig'
import { Auth } from './Auth'
import * as AuthLive from './Auth.live'
import { memory as emailMemory } from './Email'

/**
 * docs/12 §8.3: the real SDK on an in-memory D1 records one `legal_acceptances` row per document in force when an
 * account is created, through the `user.create.after` hook, and a failing hook never breaks the sign-up.
 */
const ORIGIN = 'https://vizcad.test'

const setup = () => {
  const d1: MemoryD1 = openMemoryD1()
  const layer = AuthLive.layer(d1.binding).pipe(Layer.provideMerge(emailMemory), Layer.provide(AppConfig.memory()))
  return { d1, layer }
}

const signUp = (email: string, headers: Record<string, string> = {}) =>
  Auth.use((a) =>
    a.handleIdentityRequest(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
        body: JSON.stringify({ email, password: 'correct-horse-battery', name: 'Ada' }),
      }),
    ),
  )

/** A published version, written as the admin program would (publishedAt set). */
const publish = (d1: MemoryD1, kind: string, locale: string, version: number) =>
  d1.sqlite
    .prepare(
      `INSERT INTO legal_documents (id, kind, locale, version, title, contentMd, contentHtml, effectiveAt, publishedAt, createdAt)
       VALUES (?, ?, ?, ?, 'T', 'md', '<p>md</p>', 1795514400, 1795514400, 1795514400)`,
    )
    .run(`${kind}-${locale}-${version}`, kind, locale, version)

interface AcceptanceRow {
  readonly email: string
  readonly kind: string
  readonly version: number
  readonly locale: string
}

const acceptances = (d1: MemoryD1) =>
  d1.sqlite
    .prepare('SELECT u.email AS email, a.kind AS kind, a.version AS version, a.locale AS locale FROM legal_acceptances a JOIN user u ON u.id = a.userId ORDER BY u.email, a.kind')
    .all() as unknown as Array<AcceptanceRow>

describe('legal acceptance at sign-up (docs/12 §8.3)', () => {
  it.effect('nothing in force: no row; terms in force: one row; terms and privacy: two rows, in the sign-up language', () => {
    const { d1, layer } = setup()
    return Effect.gen(function* () {
      assert.strictEqual((yield* signUp('a@example.com')).status, 200)
      assert.deepStrictEqual(acceptances(d1), [])

      publish(d1, 'terms', 'en', 1)
      publish(d1, 'terms', 'en', 2)
      assert.strictEqual((yield* signUp('b@example.com', { 'x-vizcad-locale': 'tr' })).status, 200)
      assert.deepStrictEqual(acceptances(d1), [{ email: 'b@example.com', kind: 'terms', version: 2, locale: 'en' }])

      publish(d1, 'terms', 'tr', 1)
      publish(d1, 'privacy', 'en', 1)
      // The app's language header wins over Accept-Language; without it Accept-Language decides (Google sign-up).
      yield* signUp('c@example.com', { 'x-vizcad-locale': 'tr', 'accept-language': 'de-DE' })
      yield* signUp('d@example.com', { 'accept-language': 'tr-TR,tr;q=0.9' })
      yield* signUp('e@example.com', { 'x-vizcad-locale': 'xx', 'accept-language': 'fr' })
      const rows = acceptances(d1).filter((row) => row.email !== 'b@example.com')
      assert.deepStrictEqual(rows, [
        { email: 'c@example.com', kind: 'privacy', version: 1, locale: 'en' },
        { email: 'c@example.com', kind: 'terms', version: 1, locale: 'tr' },
        { email: 'd@example.com', kind: 'privacy', version: 1, locale: 'en' },
        { email: 'd@example.com', kind: 'terms', version: 1, locale: 'tr' },
        { email: 'e@example.com', kind: 'privacy', version: 1, locale: 'en' },
        { email: 'e@example.com', kind: 'terms', version: 2, locale: 'en' },
      ])
      // A repeated sign-up of an existing address creates no user and no row.
      yield* signUp('c@example.com', { 'x-vizcad-locale': 'tr' })
      assert.strictEqual(acceptances(d1).filter((row) => row.email === 'c@example.com').length, 2)
    }).pipe(Effect.provide(layer))
  })

  it.effect('a failing acceptance write never fails the sign-up', () => {
    allowErrorLogs()
    const { d1, layer } = setup()
    return Effect.gen(function* () {
      publish(d1, 'terms', 'en', 1)
      d1.sqlite.exec('DROP TABLE legal_acceptances')
      const response = yield* signUp('a@example.com')
      assert.strictEqual(response.status, 200)
      assert.strictEqual((d1.sqlite.prepare("SELECT count(*) AS n FROM user WHERE email = 'a@example.com'").get() as { n: number }).n, 1)
    }).pipe(Effect.provide(layer))
  })
})
