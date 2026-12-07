import { Context, Layer, Option, Redacted } from 'effect'
import type { RateLimitRule } from './rateLimitWindow'

/** S3-API access to R2, used only to presign URLs (browser uploads/downloads go straight to R2). */
export interface R2Presign {
  readonly endpoint: URL
  readonly bucketName: string
  readonly accessKeyId: string
  readonly secretAccessKey: Redacted.Redacted<string>
}

/** Cloudflare API access for purging the edge cache across the zone (D4). */
export interface CachePurge {
  readonly zoneId: string
  readonly token: Redacted.Redacted<string>
}

export type AppEnv = 'production' | 'staging' | 'development'

/** Operations the shared RateLimit service protects (docs/08 §1). Each has a per-target and a per-IP counter. */
export const rateLimitActions = ['signIn', 'signUp', 'passwordReset', 'verificationEmail', 'invite', 'inviteAccept', 'inviteLookup', 'createWorkspace', 'upload', 'linkOpen', 'linkScene', 'linkDeliver', 'linkPassword', 'linkPasswordFree', 'linkPasswordLink', 'thumbnailPut', 'comment', 'derivativeStart', 'cmsWrite', 'cmsAsset', 'contact'] as const
export type RateLimitAction = (typeof rateLimitActions)[number]

export type { RateLimitRule }

export interface RateLimitRules {
  /** Counter keyed by the normalized target (email address, link id, ...). */
  readonly target: RateLimitRule
  /** Counter keyed by the client IP. */
  readonly ip: RateLimitRule
}

/** Identity layer settings (better-auth). */
export interface AuthSettings {
  /** `BETTER_AUTH_SECRET` (the production secret keeps its old name so existing sessions stay valid). */
  readonly secret: Redacted.Redacted<string>
  /**
   * `PASSWORD_REHASH`: a successful sign-in with a legacy scrypt hash rewrites it as PBKDF2 `p1$` (loginPassword.ts). Off
   * in production until the cutover, because the legacy app cannot read `p1$` (docs/08, "Giriş parolaları").
   */
  readonly rehashPasswords: boolean
  /** None when Google sign-in is not configured. */
  readonly google: Option.Option<{ readonly clientId: string; readonly clientSecret: Redacted.Redacted<string> }>
}

/** Limits per action; defaults live in AppConfig.live.ts. */
export const defaultRateLimits: Record<RateLimitAction, RateLimitRules> = {
  signIn: { target: { limit: 10, windowSeconds: 15 * 60 }, ip: { limit: 30, windowSeconds: 15 * 60 } },
  signUp: { target: { limit: 3, windowSeconds: 60 * 60 }, ip: { limit: 10, windowSeconds: 60 * 60 } },
  passwordReset: { target: { limit: 3, windowSeconds: 60 * 60 }, ip: { limit: 10, windowSeconds: 60 * 60 } },
  verificationEmail: { target: { limit: 3, windowSeconds: 60 * 60 }, ip: { limit: 10, windowSeconds: 60 * 60 } },
  // Invitation sends. The target is the workspace; its daily quota comes from Entitlements (`targetRule`), this is the fallback.
  invite: { target: { limit: 50, windowSeconds: 24 * 60 * 60 }, ip: { limit: 60, windowSeconds: 60 * 60 } },
  // Invitation acceptance (guest tokens are secrets): per IP before the token is hashed and looked up.
  inviteAccept: { target: { limit: 10, windowSeconds: 15 * 60 }, ip: { limit: 30, windowSeconds: 15 * 60 } },
  // Reading an invitation card before accepting: the same per-IP and per-account scope as acceptance, with room to reload the page.
  inviteLookup: { target: { limit: 60, windowSeconds: 15 * 60 }, ip: { limit: 120, windowSeconds: 15 * 60 } },
  // Workspace creation. The target is the user; its daily quota comes from Entitlements (`targetRule`), this is the fallback.
  createWorkspace: { target: { limit: 10, windowSeconds: 24 * 60 * 60 }, ip: { limit: 20, windowSeconds: 60 * 60 } },
  // Upload requests (`requestUpload`): per user and per IP. A drag-and-drop of a few dozen files must fit; the open-session
  // count and the storage reservation (Entitlements) bound what is actually held.
  upload: { target: { limit: 120, windowSeconds: 60 * 60 }, ip: { limit: 240, windowSeconds: 60 * 60 } },
  // New comments (`addComment`): per user and per IP; generous for a review session, tight enough to stop a flood.
  comment: { target: { limit: 60, windowSeconds: 60 * 60 }, ip: { limit: 120, windowSeconds: 60 * 60 } },
  // Opening a share link page (docs/09 §4.5): per IP, before the token is hashed and looked up. The target (a link) is not used.
  linkOpen: { target: { limit: 600, windowSeconds: 15 * 60 }, ip: { limit: 120, windowSeconds: 15 * 60 } },
  // The shared page's scene record (`/s/{token}/scene`, docs/11 §3.1): per IP, before the token is looked up. Its own
  // counter, so reading the record never eats into opening links (one read per page open, plus reloads).
  linkScene: { target: { limit: 600, windowSeconds: 15 * 60 }, ip: { limit: 120, windowSeconds: 15 * 60 } },
  // Shared-link bytes (`/s/{token}/content|model|thumbnail`, review 2026-12-07 S-F5): per IP and per link (the token's
  // digest), before the token is looked up. Each call costs a D1 read, an audit write and an R2 read; a viewer makes a few
  // per page open (Range requests included), a loop stops here.
  linkDeliver: { target: { limit: 6000, windowSeconds: 15 * 60 }, ip: { limit: 600, windowSeconds: 15 * 60 } },
  // Link password tries. The target is `<ip>|<link digest>` (one visitor on one link), so a stranger cannot lock the real
  // recipient out; the IP counter bounds guessing across links. Turnstile joins in after three failures (programs/shareLinks.ts).
  linkPassword: { target: { limit: 10, windowSeconds: 15 * 60 }, ip: { limit: 30, windowSeconds: 15 * 60 } },
  // Link password tries without Turnstile across every visitor (target = link digest, no IP), counted atomically before the
  // hashing: past ten the next tries need Turnstile, even when parallel guesses have not written their failures to the
  // security log yet (review 2026-12-07 S-F4). Exceeding it never answers 429, it asks for Turnstile.
  linkPasswordFree: { target: { limit: 10, windowSeconds: 15 * 60 }, ip: { limit: 10, windowSeconds: 15 * 60 } },
  // Link password tries across every visitor (target = link digest, no IP): a last-resort cap. Past ten failures on a link
  // every try needs Turnstile (programs/shareLinks.ts) and only tries that reach PBKDF2 count, so a few addresses cannot
  // lock the real recipient out (review 2026-12-07 S-F4); the cap only stops a Turnstile-solving flood.
  linkPasswordLink: { target: { limit: 300, windowSeconds: 15 * 60 }, ip: { limit: 300, windowSeconds: 15 * 60 } },
  // Thumbnail uploads (`putThumbnail`): per user.
  thumbnailPut: { target: { limit: 120, windowSeconds: 60 * 60 }, ip: { limit: 240, windowSeconds: 60 * 60 } },
  // GLB derivative uploads (docs/11 §2.3): one per file open or upload; a loop of retries stops here.
  derivativeStart: { target: { limit: 60, windowSeconds: 60 * 60 }, ip: { limit: 120, windowSeconds: 60 * 60 } },
  // CMS writes (docs/12 §3.2, `/api/cms`): per platform admin and per IP. An editing session saves often; a script stops here.
  cmsWrite: { target: { limit: 600, windowSeconds: 60 * 60 }, ip: { limit: 600, windowSeconds: 60 * 60 } },
  // CMS image uploads (`POST /api/cms/assets`, up to 5 MB each): per platform admin and per IP.
  cmsAsset: { target: { limit: 120, windowSeconds: 60 * 60 }, ip: { limit: 120, windowSeconds: 60 * 60 } },
  // Contact form (docs/12 §3.2, `POST /api/contact`): 5 per IP per hour, counted before Turnstile and D1. No target counter.
  contact: { target: { limit: 5, windowSeconds: 60 * 60 }, ip: { limit: 5, windowSeconds: 60 * 60 } },
}

/**
 * Keys that protect share links (docs/09 §4.1, §4.2). Both are optional in the environment; the programs that need
 * them fail with ConfigError when they are missing, the rest of the app keeps working.
 */
export interface ShareTokenKeys {
  /** The version new links are encrypted with: the highest version in `SHARE_TOKEN_KEYS`. */
  readonly active: number
  /** Version to 32-byte AES-GCM key. Old versions stay until no link row uses them any more. */
  readonly keys: ReadonlyMap<number, Redacted.Redacted<Uint8Array>>
}

/**
 * Typed, validated configuration. Business code reads config only through this service, never
 * `process.env` or `env.X`. Live layer: AppConfig.live.ts (decodes the Worker env).
 */
export class AppConfig extends Context.Service<
  AppConfig,
  {
    readonly siteUrl: URL
    /**
     * `APP_ENV`: `production` (env.production), `staging` (top level of wrangler.jsonc), `development` when unset (local).
     * Only `production` may be indexed: robots.txt opens up and the noindex header drops (docs/12 §6.5).
     */
    readonly appEnv: AppEnv
    readonly email: {
      readonly from: string
      readonly fromName: string
      /**
       * Staging only: Email sends to these recipients (exact addresses, or `@domain` entries) and logs and skips
       * everyone else. None in production, where it is never read (docs/08 uygulama notları · Faz 3b).
       */
      readonly allowlist: Option.Option<ReadonlySet<string>>
    }
    /** Origins allowed to make state-changing requests (CSRF) and used as better-auth trusted origins. Always includes the site origin. */
    readonly trustedOrigins: ReadonlySet<string>
    /** None when `BETTER_AUTH_SECRET` is not configured: the Auth layer then fails with ConfigError. */
    readonly auth: Option.Option<AuthSettings>
    readonly rateLimits: Record<RateLimitAction, RateLimitRules>
    readonly turnstile: {
      readonly secret: Redacted.Redacted<string>
      /** Frontend hostnames siteverify may report. Production must not include localhost. */
      readonly hostnames: ReadonlySet<string>
    }
    /** None when R2 S3 credentials are not configured (e.g. local dev): presigning fails with ConfigError. */
    readonly r2Presign: Option.Option<R2Presign>
    /** None when not configured (K5 open): every purge fails with CacheError and the purge drain skips (docs/12 §7.4). */
    readonly cachePurge: Option.Option<CachePurge>
    /** `SHARE_TOKEN_KEYS`: versioned AES-GCM keys that encrypt the copyable link token. None when not configured. */
    readonly shareTokenKeys: Option.Option<ShareTokenKeys>
    /** `SHARE_PROOF_KEY` (at least 32 bytes): HMAC key for link password proof cookies and delivery audit ids. None when not configured. */
    readonly shareProofKey: Option.Option<Redacted.Redacted<Uint8Array>>
    /** Days `security_log` rows are kept (D21: 90, not plan dependent). The daily job deletes older rows. */
    readonly securityLogRetentionDays: number
    /**
     * Unix seconds (`TRASH_RETENTION_FLOOR`, 0 when unset). A trashed file's retention counts from
     * `max(deletedAt or updatedAt, floor)`, so legacy trash (kept forever by the old app) is not purged in bulk at cutover.
     * Production: set to the cutover time.
     */
    readonly trashRetentionFloor: number
    /**
     * `CONTACT_RECIPIENT`: where contact form messages go when the `contact.recipient` site setting is unset (docs/12 §3.3).
     * None with no setting either: the form is closed (ConfigError).
     */
    readonly contactRecipient: Option.Option<string>
  }
>()('vizcad/AppConfig') {}

/** Fixed values for tests. Override any field with `test({ ... })`. */
export const testConfig: AppConfig['Service'] = {
  siteUrl: new URL('https://vizcad.test'),
  appEnv: 'development',
  email: { from: 'noreply@vizcad.test', fromName: 'VizCad', allowlist: Option.none() },
  trustedOrigins: new Set(['https://vizcad.test']),
  auth: Option.some({
    secret: Redacted.make('test-better-auth-secret-0123456789abcdef'),
    rehashPasswords: true,
    google: Option.some({ clientId: 'test-google-client', clientSecret: Redacted.make('test-google-secret') }),
  }),
  rateLimits: defaultRateLimits,
  turnstile: { secret: Redacted.make('test-turnstile-secret'), hostnames: new Set(['vizcad.test']) },
  r2Presign: Option.some({
    endpoint: new URL('https://account.r2.cloudflarestorage.com'),
    bucketName: 'vizcad-files-test',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: Redacted.make('wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY'),
  }),
  cachePurge: Option.none(),
  shareTokenKeys: Option.some({
    active: 2,
    keys: new Map([
      [1, Redacted.make(new Uint8Array(32).fill(1))],
      [2, Redacted.make(new Uint8Array(32).fill(2))],
    ]),
  }),
  shareProofKey: Option.some(Redacted.make(new Uint8Array(32).fill(7))),
  securityLogRetentionDays: 90,
  trashRetentionFloor: 0,
  contactRecipient: Option.some('hello@vizcad.test'),
}

export const test = (overrides: Partial<AppConfig['Service']> = {}) =>
  Layer.succeed(AppConfig, AppConfig.of({ ...testConfig, ...overrides }))
