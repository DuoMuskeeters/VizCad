/**
 * Infrastructure as code for the STAGING stack (Alchemy v2, docs/13-infra-alchemy.md).
 *   pnpm infra:plan                build, then show what a deploy would change (nothing is applied)
 *   pnpm deploy:staging:alchemy    build, then deploy through Alchemy
 * Both go through scripts/staging.ts, which removes CLOUDFLARE_ENV and passes `--stage staging`.
 *
 * What it manages: Worker `vizcad-rewrite` (the `vite build` output, uploaded unbundled like `wrangler deploy`), its
 * vars, crons, bindings (D1, R2, send_email, Durable Object RateLimiter), D1 `vizcad-staging` and R2
 * `vizcad-files-staging` (CORS and lifecycle rules). Every value comes from scripts/stagingStack.ts, which a test keeps
 * equal to the top level of wrangler.jsonc.
 *
 * Deliberately not managed (left exactly as they are):
 *   - secrets: set with `wrangler secret put`; Cloudflare keeps them across uploads (names in stagingStack.ts).
 *   - the custom domain staging.viz-cad.com: it lives in the production zone viz-cad.com, so it stays out of IaC
 *     until the cutover. Leaving `domain` unset keeps the existing attachment.
 *   - D1 migrations: `pnpm db:migrate:staging` (Wrangler), the same tool production uses (docs/13 §2).
 *
 * Every resource is `RemovalPolicy.protect()`ed: a plan that would replace or delete one fails before anything runs,
 * and so does `alchemy destroy`.
 *
 * TODO(cutover, Faz 9): production (Worker `vizcad`, its D1 and R2) is NOT modeled here and must not be added before
 * the cutover plan in docs/13 §4 is approved. stagingStack.test.ts fails if this file names a production resource.
 */
import * as Alchemy from 'alchemy'
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Effect from 'effect/Effect'
import { STAGING_STACK } from './scripts/stagingStack.ts'

const { worker, d1, r2 } = STAGING_STACK

export default Alchemy.Stack(
  STAGING_STACK.worker.name,
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage
    if (stage !== STAGING_STACK.stage) {
      return yield* Effect.die(`alchemy.run.ts models only the "${STAGING_STACK.stage}" stage, got "${stage}"`)
    }

    const database = yield* Cloudflare.D1.Database('Database', { name: d1.name })

    const bucket = yield* Cloudflare.R2.Bucket('Files', {
      name: r2.name,
      cors: r2.cors,
      lifecycleRules: r2.lifecycleRules,
    })

    const app = yield* Cloudflare.Worker('App', {
      name: worker.name,
      main: worker.main,
      bundle: false,
      assets: worker.assets,
      compatibility: { date: worker.compatibilityDate, flags: worker.compatibilityFlags },
      crons: worker.crons,
      observability: { enabled: true, logs: { enabled: true, invocationLogs: true } },
      workersDev: true,
      env: {
        ...worker.vars,
        [worker.bindings.d1]: database,
        [worker.bindings.r2]: bucket,
        [worker.bindings.email]: Cloudflare.Email.SendEmail(worker.bindings.email),
        [worker.bindings.rateLimiter.name]: Cloudflare.DurableObject(worker.bindings.rateLimiter.className),
      },
    })

    return {
      url: app.url,
      databaseId: database.databaseId,
      bucket: bucket.bucketName,
    }
  }).pipe(Alchemy.RemovalPolicy.protect()),
)
