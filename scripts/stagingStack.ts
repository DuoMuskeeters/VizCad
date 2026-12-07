/**
 * The staging stack as plain data: what alchemy.run.ts deploys (docs/13-infra-alchemy.md).
 * Only type imports from Alchemy, so tests read it without loading the IaC runtime.
 * stagingStack.test.ts keeps it equal to the top level of wrangler.jsonc (the `pnpm dev`, types and production
 * path until the cutover), and fails on any production identifier here or in alchemy.run.ts.
 */
import type * as Cloudflare from '@alchemy.run/cloudflare'
import { STAGING } from './stagingGuard.ts'

export const STAGING_STACK = {
  /** The only stage alchemy.run.ts accepts. Production is not modeled yet (cutover plan: docs/13 §4). */
  stage: 'staging',
  worker: {
    name: STAGING.worker,
    compatibilityDate: '2026-11-19',
    compatibilityFlags: ['nodejs_compat'],
    /** Built by `vite build` (@cloudflare/vite-plugin); Alchemy uploads it unbundled, like `wrangler deploy` does. */
    main: 'dist/server/index.js',
    assets: 'dist/client',
    vars: {
      SITE_URL: 'https://staging.viz-cad.com',
      TRUSTED_ORIGINS: 'https://vizcad-rewrite.ferhatrudvanogullari6.workers.dev',
      EMAIL_FROM: 'noreply@viz-cad.com',
      EMAIL_FROM_NAME: 'VizCad',
      APP_ENV: 'staging',
      PASSWORD_REHASH: '1',
      R2_BUCKET_NAME: STAGING.r2Bucket,
    },
    /** HOURLY, DAILY, PURGE in src/server/programs/cron.ts. */
    crons: ['0 * * * *', '30 3 * * *', '*/10 * * * *'],
    bindings: {
      d1: 'vizcad_auth',
      r2: 'R2_FILES_BUCKET',
      email: 'EMAIL',
      rateLimiter: { name: 'RATE_LIMITER', className: 'RateLimiter' },
    },
    /**
     * Set with `wrangler secret put` (names checked on the live Worker, 2026-12-07). Cloudflare keeps secrets a script
     * upload omits and Alchemy deletes only secrets it uploaded itself, so they survive Alchemy deploys untouched.
     */
    secrets: [
      'BETTER_AUTH_SECRET',
      'CF_PURGE_TOKEN',
      'CF_ZONE_ID',
      'CONTACT_RECIPIENT',
      'EMAIL_ALLOWLIST',
      'R2_ACCESS_KEY_ID',
      'R2_ACCOUNT_ID',
      'R2_SECRET_ACCESS_KEY',
      'SHARE_PROOF_KEY',
      'SHARE_TOKEN_KEYS',
      'TURNSTILE_SECRET',
    ],
  },
  d1: {
    name: STAGING.d1Name,
    id: STAGING.d1Id,
    /** Applied by `pnpm db:migrate:staging` (Wrangler), not by Alchemy: see docs/13 §2. */
    migrationsDir: 'drizzle',
  },
  r2: {
    name: STAGING.r2Bucket,
    /**
     * Alchemy owns these fully: anything not listed is removed on deploy. Copied from the live bucket (2026-12-07).
     * r2-cors.json is the legacy production policy (origin viz-cad.com) and must never be applied here.
     */
    cors: [
      {
        allowedOrigins: [
          'https://staging.viz-cad.com',
          'https://vizcad-rewrite.ferhatrudvanogullari6.workers.dev',
          'http://localhost:3000',
        ],
        allowedMethods: ['PUT'],
        allowedHeaders: ['content-type', 'if-none-match'],
        exposeHeaders: ['ETag'],
        maxAgeSeconds: 3600,
      },
    ] satisfies Array<Cloudflare.R2.BucketCorsRule>,
    /** Cloudflare's default rule on new buckets; leaving it out would delete it. */
    lifecycleRules: [
      {
        id: 'Default Multipart Abort Rule',
        enabled: true,
        prefix: '',
        abortMultipartUploadsTransition: { condition: { type: 'Age', maxAge: 7 * 24 * 60 * 60 } },
      },
    ] satisfies Array<Cloudflare.R2.BucketLifecycleRule>,
  },
}
