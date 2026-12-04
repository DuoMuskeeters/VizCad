import { Effect, type Layer, Result } from 'effect'
import { LOCALES, type Locale } from '#/i18n/locales'
import { contactFailureOf } from '#/shared/contact'
import { contactFailedPath, contactSentPath } from '#/shared/contactPaths'
import type { AppError } from '../errors'
import { submitContactMessage } from '../programs/contact'
import { AppConfig } from '../services/AppConfig'
import type { Db } from '../services/Db'
import type { Email } from '../services/Email'
import type { RateLimit } from '../services/RateLimit'
import type { Turnstile } from '../services/Turnstile'
import { readBinaryBody, readBody } from './body'
import { checkMutationRequest } from './csrf'
import { handle, logFields, type RequestMeta, STATUS } from './respond'

export type ContactServices = Db | AppConfig | RateLimit | Turnstile | Email

const FORM = 'application/x-www-form-urlencoded'
/** 4000 characters of message, percent-encoded multibyte text and a Turnstile token fit well below this. */
export const CONTACT_BODY_BYTES = 64 * 1024

const isForm = (request: Request) => (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() === FORM

/** The plain form's fields as an object (the last value of a repeated field wins); the program's Schema decides the rest. */
const readFormBody = (request: Request) =>
  readBinaryBody(request, CONTACT_BODY_BYTES).pipe(
    Effect.map((bytes): Record<string, string> => Object.fromEntries(
        // A plain form POST sends textarea line breaks as CRLF; count them like the browser's maxlength and JSON mode do.
        [...new URLSearchParams(new TextDecoder().decode(bytes))].map(([k, v]) => [k, v.replace(/\r\n?/g, '\n')]),
      )),
  )

const localeOf = (value: unknown): Locale => (LOCALES as ReadonlyArray<unknown>).includes(value) ? (value as Locale) : 'en'

const redirect = (location: string) => new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } })

/** The same log lines as respond.ts `errorResponse`: 5xx by tag, Turnstile failures with their fixed reason code. */
const logFailure = (error: AppError, meta: RequestMeta) =>
  STATUS[error._tag] >= 500
    ? Effect.logError('request failed').pipe(Effect.annotateLogs(logFields(error, meta)))
    : error._tag === 'CaptchaFailed'
      ? Effect.logInfo('captcha failed').pipe(Effect.annotateLogs({ ...logFields(error, meta), reason: error.reason }))
      : Effect.void

const ok = () => Response.json({ ok: true }, { status: 200, headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } })

/**
 * `POST /api/contact` (docs/12 §3.2): CSRF (POST, trusted Origin, same-origin fetch; JSON or a plain form) → body ≤ 64 KiB
 * → `submitContactMessage` (Schema, rate limit, Turnstile, store, email). Two callers:
 * - the page's script sends JSON and gets `{ ok: true }` or the usual error JSON (respond.ts);
 * - without JS the browser posts the form itself and gets a 303 to `/contact/sent` or `/contact/failed?reason=…` in the
 *   form's locale. 5xx causes are logged by tag only, as in respond.ts. A CSRF rejection never redirects.
 */
export const contactProgram = (request: Request, meta: RequestMeta) =>
  Effect.gen(function* () {
    const { trustedOrigins } = yield* AppConfig
    yield* checkMutationRequest(request, trustedOrigins, ['application/json', FORM])
    const visitor = { ip: request.headers.get('cf-connecting-ip') }
    if (!isForm(request)) {
      yield* submitContactMessage(yield* readBody(request, CONTACT_BODY_BYTES), visitor)
      return ok()
    }
    const body = yield* Effect.result(readFormBody(request))
    if (Result.isFailure(body)) return redirect(contactFailedPath('en', 'invalid'))
    const locale = localeOf(body.success['locale'])
    return yield* submitContactMessage(body.success, visitor).pipe(
      Effect.as(redirect(contactSentPath(locale))),
      Effect.catch((error) => logFailure(error, meta).pipe(Effect.as(redirect(contactFailedPath(locale, contactFailureOf(error._tag)))))),
    )
  })

export const contactResponse = (request: Request, layer: Layer.Layer<ContactServices, AppError>, meta: RequestMeta) =>
  handle(contactProgram(request, meta), layer, meta)
