import { Effect, Option, Schema } from 'effect'

/**
 * Google sign-in guard (docs/08 §1, security review 3.1: pre-account takeover). better-auth calls this
 * as the provider's `getUserInfo`, after Google has verified the code and before the SDK writes any identity.
 * It answers `null` (the SDK then redirects with an error, no session) unless:
 *  - the ID token carries a verified Google email, and
 *  - no account with that email already exists with an UNverified email.
 * Linking an existing account by email is separately off (`accountLinking.enabled = false`), so the only ways in
 * are a verified account that Google already created, or a brand new verified Google account.
 */
const Claims = Schema.Struct({
  sub: Schema.String,
  email: Schema.String,
  email_verified: Schema.Union([Schema.Boolean, Schema.Literals(['true', 'false'])]),
  name: Schema.optional(Schema.String),
  picture: Schema.optional(Schema.String),
})

export interface GoogleUserInfo {
  readonly user: {
    readonly id: string
    readonly name: string
    readonly email: string
    readonly image?: string
    readonly emailVerified: true
  }
  readonly data: unknown
}

/** An existing user with this (lowercase) email: None, or whether its email is verified. */
export type FindUserByEmail = (email: string) => Effect.Effect<Option.Option<{ readonly emailVerified: boolean }>, unknown>

const ClaimsJson = Schema.fromJsonString(Claims)

const decodeBase64UrlText = (segment: string) =>
  Effect.try({
    try: () => {
      const padded = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=')
      return new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)))
    },
    catch: () => 'malformed-id-token' as const,
  })

export const googleUserInfo = Effect.fnUntraced(function* (idToken: string | undefined, findUser: FindUserByEmail) {
  const payload = (idToken ?? '').split('.')[1]
  if (payload === undefined) return null
  // Anything unexpected (malformed token, invalid claims, database trouble) fails closed to null, never a sign-in.
  const claims = yield* Effect.option(decodeBase64UrlText(payload).pipe(Effect.flatMap(Schema.decodeUnknownEffect(ClaimsJson))))
  if (Option.isNone(claims)) return null
  if (claims.value.email_verified !== true && claims.value.email_verified !== 'true') return null
  const email = claims.value.email.trim().toLowerCase()
  const lookup = yield* Effect.option(findUser(email))
  if (Option.isNone(lookup)) return null
  if (Option.isSome(lookup.value) && !lookup.value.value.emailVerified) return null
  return {
    user: {
      id: claims.value.sub,
      name: claims.value.name ?? email,
      email,
      ...(claims.value.picture === undefined ? {} : { image: claims.value.picture }),
      emailVerified: true as const,
    },
    data: claims.value,
  } satisfies GoogleUserInfo
})
