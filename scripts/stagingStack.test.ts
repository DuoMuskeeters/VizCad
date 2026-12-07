import { readFileSync } from 'node:fs'
import { unstable_readConfig } from 'wrangler'
import { describe, expect, it } from 'vitest'
import { DAILY, HOURLY, PURGE } from '../src/server/programs/cron'
import { checkStagingConfig, PRODUCTION, STAGING } from './stagingGuard'
import { STAGING_STACK } from './stagingStack'

const sources = {
  'alchemy.run.ts': readFileSync('alchemy.run.ts', 'utf8'),
  'scripts/stagingStack.ts': readFileSync('scripts/stagingStack.ts', 'utf8'),
}

/** Code only: the header comments name production on purpose (the cutover TODO). */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/**
 * Every way a production resource could be named in TypeScript source. The production D1 *name* is left out: it is
 * also the D1 binding name in both environments. The database itself is covered by its id here and by the guard below.
 */
const productionMarkers = [
  PRODUCTION.d1Id,
  PRODUCTION.r2Bucket,
  `'${PRODUCTION.worker}'`,
  `"${PRODUCTION.worker}"`,
  `\`${PRODUCTION.worker}\``,
  `'${PRODUCTION.siteUrl}`,
  `"${PRODUCTION.siteUrl}`,
  'env.production',
  "'production'",
  '"production"',
]

describe('Alchemy staging stack (alchemy.run.ts)', () => {
  it.each(Object.entries(sources))('%s names no production resource', (_file, text) => {
    const found = productionMarkers.filter((marker) => code(text).includes(marker))
    expect(found).toEqual([])
  })

  it.each(Object.entries(sources))('%s cannot reach production indirectly (PRODUCTION constant, domains, routes)', (_file, text) => {
    const source = code(text)
    expect(source).not.toMatch(/\bPRODUCTION\b/)
    expect(source).not.toMatch(/\b(domain|domains|routes|route|zone|zoneId)\s*:/)
    // Only staging.viz-cad.com and the noreply@ sender may mention the production zone.
    expect(source.replace(/staging\.viz-cad\.com|noreply@viz-cad\.com/g, '')).not.toMatch(/viz-cad\.com/)
  })

  it('pins the Durable Object class name (a rename without renamedFrom deletes the namespace and its data)', () => {
    expect(STAGING_STACK.worker.bindings.rateLimiter).toEqual({ name: 'RATE_LIMITER', className: 'RateLimiter' })
    expect(code(sources['alchemy.run.ts'])).toContain('Cloudflare.DurableObject(worker.bindings.rateLimiter.className)')
  })

  it('alchemy.run.ts takes every resource name from STAGING_STACK, never a literal', () => {
    // A literal name could drift from the guard; the spec below is the one checked against production.
    expect(code(sources['alchemy.run.ts'])).not.toMatch(/name:\s*['"`]/)
  })

  it('protects every resource from replacement and deletion', () => {
    // protect() must wrap the whole stack generator, not a single resource.
    expect(code(sources['alchemy.run.ts'])).toMatch(/\}\)\.pipe\(Alchemy\.RemovalPolicy\.protect\(\)\),\s*\)\s*$/)
  })

  it('passes the staging guard used before every Wrangler deploy', () => {
    const asWrangler = {
      name: STAGING_STACK.worker.name,
      vars: STAGING_STACK.worker.vars,
      d1_databases: [{ database_name: STAGING_STACK.d1.name, database_id: STAGING_STACK.d1.id }],
      r2_buckets: [{ bucket_name: STAGING_STACK.r2.name }],
      cors: STAGING_STACK.r2.cors,
    }
    expect(checkStagingConfig(asWrangler)).toEqual([])
    expect(STAGING_STACK.d1.name).not.toBe(PRODUCTION.d1Name)
    expect(STAGING_STACK.stage).toBe('staging')
  })

  it('matches the top level of wrangler.jsonc (staging) until the cutover', () => {
    const wrangler = unstable_readConfig({ config: 'wrangler.jsonc' })
    const { worker, d1, r2 } = STAGING_STACK
    expect(wrangler.name).toBe(worker.name)
    expect(wrangler.compatibility_date).toBe(worker.compatibilityDate)
    expect(wrangler.compatibility_flags).toEqual(worker.compatibilityFlags)
    expect(wrangler.vars).toEqual(worker.vars)
    expect(wrangler.triggers.crons).toEqual(worker.crons)
    expect(wrangler.workers_dev).toBe(true)
    expect(wrangler.d1_databases).toEqual([
      expect.objectContaining({ binding: worker.bindings.d1, database_name: d1.name, database_id: d1.id, migrations_dir: d1.migrationsDir }),
    ])
    expect(wrangler.r2_buckets).toEqual([expect.objectContaining({ binding: worker.bindings.r2, bucket_name: r2.name })])
    expect(wrangler.send_email).toEqual([expect.objectContaining({ name: worker.bindings.email })])
    expect(wrangler.durable_objects.bindings).toEqual([
      expect.objectContaining({ name: worker.bindings.rateLimiter.name, class_name: worker.bindings.rateLimiter.className }),
    ])
  })

  it('declares the Durable Object with `exports` on staging only (Cloudflare refuses `migrations` after an exports deploy)', () => {
    const staging = unstable_readConfig({ config: 'wrangler.jsonc' })
    const production = unstable_readConfig({ config: 'wrangler.jsonc', env: 'production' })
    const { className } = STAGING_STACK.worker.bindings.rateLimiter
    expect(staging.exports).toEqual({ [className]: { type: 'durable-object', storage: 'sqlite' } })
    expect(staging.migrations).toEqual([])
    // `exports` is inherited by environments: production must override it and keep its migrations until the cutover.
    expect(production.exports).toEqual({})
    expect(production.migrations).toEqual([{ tag: 'v1-rate-limiter', new_sqlite_classes: [className] }])
  })

  it('runs the same crons as src/server/programs/cron.ts', () => {
    expect(STAGING_STACK.worker.crons).toEqual([HOURLY, DAILY, PURGE])
  })

  it('never declares a secret as a plain var (a collision fails the deploy)', () => {
    const vars = Object.keys(STAGING_STACK.worker.vars)
    expect(STAGING_STACK.worker.secrets.filter((name) => vars.includes(name))).toEqual([])
  })

  it('keeps the R2 CORS origins on staging hosts', () => {
    const origins = STAGING_STACK.r2.cors.flatMap((rule) => rule.allowedOrigins)
    expect(origins).toContain(STAGING_STACK.worker.vars.SITE_URL)
    expect(origins).not.toContain(PRODUCTION.siteUrl)
    expect(STAGING.r2Bucket).toBe(STAGING_STACK.r2.name)
  })
})
