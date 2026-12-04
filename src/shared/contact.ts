/**
 * The contact form's contract (docs/12 §3.1, §8.1), shared by the page (client checks, field names) and the server
 * (`programs/contact.ts` decodes with Schema against the same limits). Plain TypeScript: safe in the browser.
 */

/** Field limits; the `contact_messages` CHECK enforces name, company and message too. */
export const CONTACT_LIMITS = { name: 80, email: 254, company: 120, message: 4000 } as const

/** Form field names, for both the plain HTML form POST and the JSON body. */
export const CONTACT_FIELDS = ['name', 'email', 'company', 'message', 'locale', 'turnstileToken'] as const
export type ContactField = (typeof CONTACT_FIELDS)[number]

/** Turnstile action of the form; siteverify must report the same. */
export const CONTACT_TURNSTILE_ACTION = 'contact'

/** Endpoint of the form. Without JS the browser posts the form here and follows a 303 to a result page. */
export const CONTACT_ENDPOINT = '/api/contact'

/** One line, no control characters (name, company). `email` adds the address shape. */
export const SINGLE_LINE = /^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]*$/
/** A single address: no display name, spaces, line breaks or control characters (it becomes `Reply-To`). */
export const EMAIL_PATTERN = /^[^\s@<>()",;:\\\u0000-\u001f\u007f-\u009f\u2028\u2029]+@[^\s@<>()",;:\\\u0000-\u001f\u007f-\u009f\u2028\u2029]+\.[^\s@<>()",;:\\\u0000-\u001f\u007f-\u009f\u2028\u2029]+$/

/** Why a submission failed, as the result page and the inline form show it. */
export const contactFailures = ['invalid', 'captcha', 'rate', 'unavailable'] as const
export type ContactFailure = (typeof contactFailures)[number]

/** The error tag of `POST /api/contact` (JSON mode) mapped to what the visitor is told. */
export const contactFailureOf = (tag: string | undefined): ContactFailure =>
  tag === 'ValidationError' || tag === 'PayloadTooLarge'
    ? 'invalid'
    : tag === 'CaptchaFailed'
      ? 'captcha'
      : tag === 'RateLimitExceeded'
        ? 'rate'
        : 'unavailable'

/** Client-side check before sending (the server repeats it). Returns the first problem per field. */
export type ContactProblem = 'required' | 'tooLong' | 'invalid'

export const checkContactFields = (values: {
  readonly name: string
  readonly email: string
  readonly company: string
  readonly message: string
}): Partial<Record<'name' | 'email' | 'company' | 'message', ContactProblem>> => {
  const problems: Partial<Record<'name' | 'email' | 'company' | 'message', ContactProblem>> = {}
  const name = values.name.trim()
  const email = values.email.trim()
  const company = values.company.trim()
  const message = values.message.trim()
  if (name === '') problems.name = 'required'
  else if (name.length > CONTACT_LIMITS.name) problems.name = 'tooLong'
  else if (!SINGLE_LINE.test(name)) problems.name = 'invalid'
  if (email === '') problems.email = 'required'
  else if (email.length > CONTACT_LIMITS.email || !EMAIL_PATTERN.test(email)) problems.email = 'invalid'
  if (company.length > CONTACT_LIMITS.company) problems.company = 'tooLong'
  else if (!SINGLE_LINE.test(company)) problems.company = 'invalid'
  if (message === '') problems.message = 'required'
  else if (message.length > CONTACT_LIMITS.message) problems.message = 'tooLong'
  return problems
}
