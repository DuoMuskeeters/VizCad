/**
 * Input rules shared by the browser forms and the server's boundary schemas (A-F5), so the two cannot drift: the
 * agreement test (validation.test.ts) feeds the same samples through both. No `effect` here: this ships to the client.
 */

export const EMAIL_MAX = 254
/** One `@`, a dot in the domain, no whitespace. Deliberately loose: the confirmation mail is the real check. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** An address as typed: surrounding whitespace is ignored (and trimmed before use). */
export const isEmailAddress = (value: string): boolean => {
  const email = value.trim()
  return email.length > 0 && email.length <= EMAIL_MAX && EMAIL_PATTERN.test(email)
}

export const DISPLAY_NAME_MAX = 64
/** A single line: no CR, LF or Unicode line/paragraph separators. */
export const ONE_LINE = /^[^\r\n\u2028\u2029]*$/
/** Link-like text (`https://…`, `www.…`) is refused in names that are shown back to other people. */
export const LINK_LIKE = /:\/\/|www\./i
