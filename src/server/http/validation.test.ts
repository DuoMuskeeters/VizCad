import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { validateEmail, validateName } from '#/auth/validation'
import { EmailAddress } from './app'
import { DisplayName } from './auth'

/** A-F5: the browser forms and the server schemas share src/shared/validation.ts; these samples pin them together. */
const accepts = (schema: Schema.Codec<string, string>) => (value: string) => Schema.is(schema)(value)

const emails = [
  'a@b.co', 'first.last+tag@sub.example.com', '  padded@example.com  ', 'ü@ä.de',
  `  ${'a'.repeat(249)}@b.co  `, `  ${'a'.repeat(250)}@b.co  `,
  '', ' ', 'plain', 'a@b', '@b.co', 'a@.co', 'a b@c.co', 'a@b.co\nx', 'a@@b.co', `${'a'.repeat(250)}@b.co`, `${'a'.repeat(245)}@b.co`,
]
const names = [
  'Ada Lovelace', 'Şule Ç.', 'x'.repeat(64), 'x'.repeat(65), 'line\nbreak', 'para\u2029graph', 'see https://evil.test', 'www.evil.test', 'Mr. WWW', '',
]

describe('client and server validators agree (shared/validation.ts)', () => {
  it.each(emails)('email %j', (value) => {
    expect(validateEmail(value) === null).toBe(accepts(EmailAddress)(value))
  })

  it.each(names)('display name %j: the form never accepts what the server refuses', (value) => {
    // The form also requires a name; the server takes an empty one (it falls back to the address).
    if (validateName(value) === null) expect(accepts(DisplayName)(value)).toBe(true)
    if (value.trim() !== '') expect(validateName(value) === null).toBe(accepts(DisplayName)(value))
  })
})
