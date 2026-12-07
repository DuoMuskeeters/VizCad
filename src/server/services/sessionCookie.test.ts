import { assert, describe, it } from 'vitest'
import { readCookie, withoutRepeatedCookies } from './sessionCookie'

/** Review 2026-12-07 S-F9: a cookie name sent twice (one planted by a sibling subdomain) never picks a session. */
describe('repeated cookies', () => {
  it('readCookie reads a repeated name as none, a single one as its value', () => {
    assert.strictEqual(readCookie('a=1; s=own', 's'), 'own')
    assert.isUndefined(readCookie('s=planted; a=1; s=own', 's'))
    assert.isUndefined(readCookie('s="x"; s=x', 's'))
  })

  it('withoutRepeatedCookies drops every copy of a repeated name and keeps the rest', () => {
    assert.isUndefined(withoutRepeatedCookies(null))
    assert.isUndefined(withoutRepeatedCookies('a=1; s=own'), 'nothing repeats: the header is used as is')
    assert.strictEqual(withoutRepeatedCookies('s=planted; a=1; s=own; b=2'), 'a=1; b=2')
    assert.strictEqual(withoutRepeatedCookies('s=1;s=2'), '')
  })
})
