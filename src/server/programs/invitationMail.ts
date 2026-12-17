import { Effect } from 'effect'
import type { Locale } from '#/i18n/locales'
import { invitationEmail } from '../emails/invitations'
import { AppConfig } from '../services/AppConfig'
import { Background } from '../services/Background'
import { Email } from '../services/Email'
import { Entitlements } from '../services/Entitlements'
import { RateLimit } from '../services/RateLimit'
import type { Caller } from './ids'

const DAY = 24 * 60 * 60

/**
 * Invitation send quota: per IP, per workspace and per user, with the daily limits from Entitlements. Runs before anything is
 * written or sent (docs/08 §1 `RateLimit`).
 */
export const limitInvites = Effect.fnUntraced(function* (caller: Caller, workspaceId: string) {
  const limits = yield* (yield* Entitlements).limits(workspaceId)
  const limiter = yield* RateLimit
  yield* limiter.hit({ action: 'invite', ip: caller.ip })
  yield* limiter.hit({ action: 'invite', target: workspaceId, targetRule: { limit: limits.invitesPerDay, windowSeconds: DAY } })
  // One user cannot multiply the workspace quota by spreading invitations over many workspaces.
  const own = yield* (yield* Entitlements).userLimits(caller.userId)
  yield* limiter.hit({ action: 'invite', target: `user:${caller.userId}`, targetRule: { limit: own.invitesPerUserPerDay, windowSeconds: DAY } })
})

/**
 * Sends an invitation after the response (`Background`). A failed send is logged by tag and swallowed: the invitation
 * row stays, and inviting the same address again resends from that row.
 */
export const sendInvitation = Effect.fnUntraced(function* (input: {
  readonly kind: 'member' | 'guest'
  readonly to: string
  readonly path: string
  readonly locale: Locale
  readonly inviterEmail: string
}) {
  const { siteUrl } = yield* AppConfig
  const email = yield* Email
  const background = yield* Background
  const url = new URL(input.path, siteUrl).toString()
  const message = invitationEmail({ kind: input.kind, locale: input.locale, inviterEmail: input.inviterEmail, url })
  yield* background.run(
    email.send({ to: input.to, ...message }).pipe(
      Effect.catchTag('EmailError', () => Effect.logError('invitation email failed').pipe(Effect.annotateLogs({ error: 'EmailError', operation: `${input.kind}Invitation` }))),
      Effect.asVoid,
    ),
  )
})

export const normalizeEmail = (address: string) => address.trim().toLowerCase()
