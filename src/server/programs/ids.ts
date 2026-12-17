import { Clock, Effect } from 'effect'
import { millisToUnixSeconds } from '../time'

/** The signed-in caller, resolved by the HTTP layer from the session. Never carries product permission. */
export interface Caller {
  readonly userId: string
  readonly email: string
  readonly emailVerified: boolean
  /** `cf-ray`, stored on activity rows. */
  readonly requestId: string
  /** `cf-connecting-ip`: rate limits, and the security log of link and download events (docs/09 §7.2a); never the access log. */
  readonly ip: string | null
  /** `User-Agent`, for the security log only (truncated to 256 characters before it is written). */
  readonly userAgent?: string | null
}

/** What the security log records about a request (D21). Everything else about the request stays out of storage. */
export interface Trace {
  readonly requestId: string
  readonly ip: string | null
  readonly userAgent: string | null
}

/** At most 256 characters (the table's CHECK), cut on a whole code point; empty becomes null. */
export const truncateUserAgent = (userAgent: string | null | undefined) => {
  const text = Array.from(userAgent ?? '').slice(0, 256).join('').trim()
  return text === '' ? null : text
}

/** IP as sent by Cloudflare, bounded (an IPv6 address is at most 45 characters). */
export const truncateIp = (ip: string | null | undefined) => {
  const text = (ip ?? '').trim().slice(0, 64)
  return text === '' ? null : text
}

export const traceOf = (caller: Caller): Trace => ({
  requestId: caller.requestId,
  ip: truncateIp(caller.ip),
  userAgent: truncateUserAgent(caller.userAgent),
})

/** UTC Unix seconds from Effect's Clock (TestClock in tests). */
export const nowSeconds = Clock.currentTimeMillis.pipe(Effect.map(millisToUnixSeconds))

/** 2100-01-01T00:00:00Z: the largest timestamp any input may carry (a Date holds far more; stored values stay sane). */
export const maxUnixSeconds = 4102444800

export const newId = Effect.sync(() => crypto.randomUUID())

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A ULID (26 Crockford base32 characters: 48-bit millisecond time, 80 random bits). Sorts by creation time. */
const ulidAt = (millis: number) => {
  let time = ''
  for (let rest = Math.floor(millis), i = 0; i < 10; i++, rest = Math.floor(rest / 32)) time = CROCKFORD[rest % 32] + time
  const random = crypto.getRandomValues(new Uint8Array(16))
  return time + Array.from(random, (byte) => CROCKFORD[byte & 31]).join('')
}

export const newUlid = Clock.currentTimeMillis.pipe(Effect.map(ulidAt))
