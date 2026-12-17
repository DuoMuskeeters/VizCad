import { Effect, type Layer, Schema } from 'effect'
import { type AppError, ResourceUnavailable, ValidationError } from '../errors'
import { deliverLinkContent, deliverLinkModel, deliverLinkThumbnail, getLinkScene, type LinkRequest, resolveShareLink, verifyLinkPassword } from '../programs/shareLinks'
import { AppConfig } from '../services/AppConfig'
import type { Db } from '../services/Db'
import type { Entitlements } from '../services/Entitlements'
import type { RateLimit } from '../services/RateLimit'
import type { Storage } from '../services/Storage'
import type { Turnstile } from '../services/Turnstile'
import { readBody } from './body'
import { checkMutationRequest, checkReadRequest } from './csrf'
import { deliveryResponse } from './files'
import { handle, type RequestMeta } from './respond'
import { isOneOf } from '#/shared/domain'

export type ShareServices = Db | AppConfig | Storage | RateLimit | Turnstile | Entitlements

/**
 * Every link endpoint: `GET /s/{token}/{get}` and `POST /api/s/{post}`. The routing below is built from this table, and
 * rateLimitCoverage.test.ts requires each one to hit a rate limit before any D1 or R2 call.
 */
const DELIVERIES = ['content', 'model', 'thumbnail'] as const
export const LINK_ROUTES = { get: [...DELIVERIES, 'scene'], post: ['resolve', 'password'] } as const
const DELIVERY_PATH = new RegExp(`^/s/([^/]+)/(${DELIVERIES.join('|')})$`)
const SCENE_PATH = /^\/s\/([^/]+)\/scene$/
const API_PREFIX = '/api/s/'
const isPostRoute = isOneOf(LINK_ROUTES.post)

const Token = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
const ResolveBody = Schema.Struct({ token: Token })
const PasswordBody = Schema.Struct({
  token: Token,
  password: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  turnstileToken: Schema.optional(Schema.String.check(Schema.isMaxLength(2048))),
})

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, body: unknown) =>
  Schema.decodeUnknownEffect(schema)(body, { onExcessProperty: 'error' }).pipe(Effect.mapError(() => new ValidationError({ message: 'invalid request body' })))

interface PostResult<O> {
  readonly data: O
  readonly setCookie?: string | null
}

interface PostOperation<I = unknown, O = unknown> {
  readonly run: (body: unknown, visitor: LinkRequest) => Effect.Effect<PostResult<O>, AppError, ShareServices>
  readonly '~input'?: I
}

const postOp = <S extends Schema.Top & { readonly DecodingServices: never }, O>(
  schema: S,
  run: (input: S['Type'], visitor: LinkRequest) => Effect.Effect<PostResult<O>, AppError, ShareServices>,
): PostOperation<S['Encoded'], O> => ({
  run: (body, visitor) => decode(schema, body).pipe(Effect.flatMap((input) => run(input, visitor))),
})

const postOperations = {
  resolve: postOp(ResolveBody, (input, visitor) => resolveShareLink(visitor, input.token).pipe(Effect.map((data) => ({ data })))),
  password: postOp(PasswordBody, (input, visitor) =>
    verifyLinkPassword(visitor, { token: input.token, password: input.password, turnstileToken: input.turnstileToken }).pipe(
      Effect.map((proven): PostResult<{ readonly verified: true }> => ({ data: { verified: true }, setCookie: proven.setCookie })),
    )),
} satisfies Readonly<Record<(typeof LINK_ROUTES.post)[number], PostOperation>>

/** The typed contract of `POST /api/s/<operation>` (`import type` on the client: erased, no server code ships). */
export type SharePostApi = {
  readonly [K in keyof typeof postOperations]: (typeof postOperations)[K] extends PostOperation<infer I, infer O>
    ? { readonly input: I; readonly output: O }
    : never
}

const linkRequest = (request: Request): LinkRequest => ({
  requestId: request.headers.get('cf-ray') ?? 'none',
  ip: request.headers.get('cf-connecting-ip'),
  userAgent: request.headers.get('user-agent'),
  cookie: request.headers.get('cookie'),
})

const json = (data: unknown, setCookie: string | null = null) => {
  const headers = new Headers({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' })
  if (setCookie !== null) headers.append('set-cookie', setCookie)
  return Response.json({ ok: true, data }, { status: 200, headers })
}

/**
 * Link endpoints (docs/09 §4): no session, no application cookie reads; the only credential is the token in the path or
 * body, plus the password proof cookie. No endpoint takes a query string (a password in the URL is a 400, not a feature).
 * The POSTs go through the CSRF boundary; the GETs accept same-origin requests only, so another site cannot make a visitor's
 * browser write download records.
 */
export const shareProgram = (request: Request) =>
  Effect.gen(function* () {
    const url = new URL(request.url)
    if (url.search !== '') return yield* new ValidationError({ message: 'no query string' })
    const { trustedOrigins } = yield* AppConfig
    const visitor = linkRequest(request)

    const delivery = DELIVERY_PATH.exec(url.pathname)
    if (delivery !== null) {
      yield* checkReadRequest(request, trustedOrigins)
      const token = delivery[1] ?? ''
      const range = request.headers.get('range')
      return deliveryResponse(
        delivery[2] === 'content'
          ? yield* deliverLinkContent(visitor, token, range)
          : delivery[2] === 'model'
            ? yield* deliverLinkModel(visitor, token, range)
            : yield* deliverLinkThumbnail(visitor, token),
      )
    }

    const scene = SCENE_PATH.exec(url.pathname)
    if (scene !== null) {
      yield* checkReadRequest(request, trustedOrigins)
      return json(yield* getLinkScene(visitor, scene[1] ?? ''))
    }

    const name = url.pathname.startsWith(API_PREFIX) ? url.pathname.slice(API_PREFIX.length) : ''
    if (!isPostRoute(name)) return yield* new ResourceUnavailable()
    yield* checkMutationRequest(request, trustedOrigins)
    const body = yield* readBody(request)
    const result = yield* postOperations[name].run(body, visitor)
    return json(result.data, result.setCookie ?? null)
  })

/** Everything under /s and /api/s: never cached, no referrer (the token is in the URL), never sniffed. */
const withLinkHeaders = (response: Response) => {
  const headers = new Headers(response.headers)
  headers.set('referrer-policy', 'no-referrer')
  headers.set('x-content-type-options', 'nosniff')
  headers.set('cache-control', 'private, no-store')
  return new Response(response.body, { status: response.status, headers })
}

export const shareResponse = (request: Request, layer: Layer.Layer<ShareServices, AppError>, meta: RequestMeta) =>
  handle(shareProgram(request), layer, meta).pipe(Effect.map(withLinkHeaders))
