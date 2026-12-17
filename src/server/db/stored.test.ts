import { assert, describe, it } from '@effect/vitest'
import { Effect, Exit } from 'effect'
import { byLocale, LOCALES } from '#/i18n/locales'
import { StoredDataInvalid } from '../errors'
import { decodeStored, LocaleListJson } from './stored'

const where = { table: 'post_translations', column: 'locale' } as const
const decode = decodeStored(LocaleListJson, where)

describe('decodeStored (A-F6)', () => {
  it.effect('decodes a JSON aggregate into typed values', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* decode('["en","tr"]'), ['en', 'tr'])
      assert.deepStrictEqual(yield* decode('[]'), [])
    }),
  )

  it.effect.each(['["xx"]', '["en",1]', '{"en":true}', 'not json', '', null])('a stored value outside the schema is StoredDataInvalid: %j', (value) =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(decode(value))
      assert.deepStrictEqual(exit, Exit.fail(new StoredDataInvalid(where)))
    }),
  )

  it('byLocale fills every locale, in LOCALES order', () => {
    const record = byLocale((locale) => locale.toUpperCase())
    assert.deepStrictEqual(Object.keys(record), [...LOCALES])
    assert.deepStrictEqual(Object.values(record), LOCALES.map((l) => l.toUpperCase()))
  })
})
