/**
 * The only way to run remote commands against staging (D18: the orchestrator deploys by hand).
 *   node scripts/staging.ts migrate   apply drizzle/ migrations to D1 vizcad-staging
 *   node scripts/staging.ts deploy [--allow-dirty] [--allow-branch] [--yes]
 *                                     gated build and deploy Worker vizcad-rewrite (Wrangler; V-F12)
 *   node scripts/staging.ts plan [--adopt] [--detailed]
 *                                     build, then `alchemy plan` for the staging stack (alchemy.run.ts; nothing applied)
 *   node scripts/staging.ts alchemy [--adopt] [--yes] [--detailed] [--allow-dirty] [--allow-branch]
 *                                     gated build and `alchemy deploy` for the staging stack (docs/13-infra-alchemy.md, V-F12)
 *   node scripts/staging.ts backfill  personal workspace backfill on D1 vizcad-staging (docs/08 §3 step 2), then
 *                                     print the verification counts (all must be 0)
 *   node scripts/staging.ts materialize [--source-wins]
 *                                     copy legacy posts into the `en` translation tables on vizcad-staging (docs/12
 *                                     §1.5), print the report and the verification counts (all must be 0)
 * CLOUDFLARE_ENV is removed so an inherited `production` cannot switch the target, the database is named
 * explicitly (`vizcad-staging` does not exist in env.production), and the config Wrangler will actually
 * read (the build's redirect, if any) is checked by stagingGuard before Wrangler runs.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { backfillStatements, verifyQueries } from './backfillPersonalWorkspaces.ts'
import { finish, materializeVia } from './materializeLegacyTranslations.ts'
import {
  type CommandOutcome,
  type CommandOutput,
  formatSummaryTable,
  parseStagingArgs,
  runDeployGates,
  STAGING_SITE_URL,
} from './stagingGates.ts'
import { checkStagingConfig, STAGING } from './stagingGuard.ts'
import { STAGING_STACK } from './stagingStack.ts'

const childEnv = { ...process.env }
delete childEnv['CLOUDFLARE_ENV']
// Public Turnstile site key of the staging widget ("vizcad staging", hosts staging.viz-cad.com and vizcad-rewrite…workers.dev); not a secret.
childEnv['VITE_TURNSTILE_SITE_KEY'] ??= '0x4AAAAAAGRHCReriMa9b6dW'
// Alchemy: no usage telemetry, and the stage is always passed explicitly below.
childEnv['ALCHEMY_TELEMETRY_DISABLED'] = '1'
delete childEnv['ALCHEMY_STAGE']

const run = (args: ReadonlyArray<string>) => {
  const result = spawnSync('pnpm', ['exec', ...args], { stdio: 'inherit', env: childEnv })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const runInherit = (command: string, args: ReadonlyArray<string>): CommandOutcome => {
  const result = spawnSync(command, [...args], { stdio: 'inherit', env: childEnv })
  return { ok: result.status === 0 }
}

const runCapture = (command: string, args: ReadonlyArray<string>): CommandOutput => {
  const result = spawnSync(command, [...args], {
    env: childEnv,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return { ok: result.status === 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function stop(message: string): never {
  console.error(`staging: ${message}`)
  return process.exit(1)
}

const REDIRECT = resolve('.wrangler/deploy/config.json')

/** The config Wrangler reads from this directory: the build redirect if present, else wrangler.jsonc. */
const redirectTarget = (): { readonly ok: true; readonly path: string | null } | { readonly ok: false; readonly error: string } => {
  if (!existsSync(REDIRECT)) return { ok: true, path: null }
  const raw: unknown = JSON.parse(readFileSync(REDIRECT, 'utf8'))
  const configPath = typeof raw === 'object' && raw !== null && 'configPath' in raw && typeof raw.configPath === 'string' ? raw.configPath : undefined
  return configPath ? { ok: true, path: resolve(dirname(REDIRECT), configPath) } : { ok: false, error: `${REDIRECT} has no configPath` }
}

const checkRedirectFile = (path: string): CommandOutcome => {
  const problems = checkStagingConfig(JSON.parse(readFileSync(path, 'utf8')))
  if (problems.length > 0) {
    return { ok: false, detail: `refusing to continue, ${path} does not target staging: ${problems.join('; ')}` }
  }
  return { ok: true }
}

const verifyOrStop = (path: string) => {
  const res = checkRedirectFile(path)
  if (!res.ok) stop(res.detail ?? `${path} does not target staging`)
}

const verifyRedirectIfPresentOrStop = () => {
  const target = redirectTarget()
  if (!target.ok) stop(target.error)
  if (target.path) verifyOrStop(target.path)
}

/** Builds the Worker and checks the config the build produced targets staging (shared by Wrangler and Alchemy deploys). */
const buildStagingOutcome = (): CommandOutcome => {
  const built = runInherit('pnpm', ['run', 'build'])
  if (!built.ok) return { ok: false, detail: 'pnpm build failed' }
  const target = redirectTarget()
  if (!target.ok) return { ok: false, detail: target.error }
  const expected = resolve('dist/server/wrangler.json')
  if (target.path !== expected) return { ok: false, detail: `build redirect points to ${String(target.path)}, expected ${expected}` }
  const guard = checkRedirectFile(expected)
  if (!guard.ok) return guard
  return { ok: true, detail: 'pnpm build + stagingGuard' }
}

/**
 * Alchemy picks the account from the environment and finds D1 by name, so without local state a wrong account or a
 * missing `vizcad-staging` would create a fresh empty database. Refuse unless both point at the known staging ones.
 */
const checkAlchemyTargetOutcome = (): CommandOutcome => {
  const account = childEnv['CLOUDFLARE_ACCOUNT_ID']
  if (account !== STAGING.accountId) {
    return { ok: false, detail: `CLOUDFLARE_ACCOUNT_ID must be the staging account ${STAGING.accountId}` }
  }
  const result = spawnSync('pnpm', ['exec', 'wrangler', 'd1', 'info', STAGING.d1Name, '--json'], {
    env: childEnv,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  if (result.status !== 0) {
    return { ok: false, detail: `could not read D1 ${STAGING.d1Name}; refusing to let Alchemy create it` }
  }
  const info: unknown = JSON.parse(result.stdout)
  const uuid = typeof info === 'object' && info !== null && 'uuid' in info ? info.uuid : undefined
  if (uuid !== STAGING.d1Id) {
    return { ok: false, detail: `D1 ${STAGING.d1Name} has id ${String(uuid)}, expected ${STAGING.d1Id}` }
  }
  return { ok: true, detail: `account + D1 ${STAGING.d1Name} verified` }
}

const parsed = parseStagingArgs(process.argv.slice(2))
if (!parsed.ok) stop(parsed.error)

if (parsed.command === 'migrate') {
  verifyRedirectIfPresentOrStop()
  run(['wrangler', 'd1', 'migrations', 'apply', STAGING.d1Name, '--remote'])
} else if (parsed.command === 'plan') {
  const targetCheck = checkAlchemyTargetOutcome()
  if (!targetCheck.ok) stop(targetCheck.detail ?? 'alchemy target check failed')
  const built = buildStagingOutcome()
  if (!built.ok) stop(built.detail ?? 'staging build failed')
  run(['alchemy', 'plan', 'alchemy.run.ts', '--stage', STAGING_STACK.stage, ...parsed.alchemyFlags])
} else if (parsed.command === 'deploy' || parsed.command === 'alchemy') {
  const alchemyFlags = parsed.command === 'alchemy' ? parsed.alchemyFlags : []
  const report = await runDeployGates(
    {
      mode: parsed.command,
      gates: parsed.gates,
      siteUrl: STAGING_SITE_URL,
      alchemyFlags,
    },
    {
      gitStatus: () => runCapture('git', ['status', '--porcelain']),
      gitBranch: () => runCapture('git', ['rev-parse', '--abbrev-ref', 'HEAD']),
      runCheck: () => runInherit('pnpm', ['run', 'check']),
      listMigrations: () => {
        const target = redirectTarget()
        if (!target.ok) return { ok: false, stdout: '', stderr: target.error }
        if (target.path) {
          const guard = checkRedirectFile(target.path)
          if (!guard.ok) return { ok: false, stdout: '', stderr: guard.detail ?? 'stagingGuard failed' }
        }
        return runCapture('pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'list', STAGING.d1Name, '--remote'])
      },
      runBuild: buildStagingOutcome,
      ...(parsed.command === 'alchemy' ? { checkAlchemyTarget: checkAlchemyTargetOutcome } : {}),
      runDeploy: () =>
        parsed.command === 'alchemy'
          ? runInherit('pnpm', ['exec', 'alchemy', 'deploy', 'alchemy.run.ts', '--stage', STAGING_STACK.stage, ...alchemyFlags])
          : runInherit('pnpm', ['exec', 'wrangler', 'deploy']),
      fetch: (input, init) => globalThis.fetch(input, init),
    },
  )
  console.log(`\n${formatSummaryTable(report)}\n`)
  if (!report.ok) process.exit(1)
} else if (parsed.command === 'backfill') {
  verifyRedirectIfPresentOrStop()
  mkdirSync('.wrangler', { recursive: true })
  const file = resolve('.wrangler/backfill-personal-workspaces.sql')
  writeFileSync(file, `${backfillStatements.join('\n\n')}\n`)
  run(['wrangler', 'd1', 'execute', STAGING.d1Name, '--remote', `--file=${file}`])
  for (const [name, query] of Object.entries(verifyQueries)) {
    console.log(`verify: ${name}`)
    run(['wrangler', 'd1', 'execute', STAGING.d1Name, '--remote', `--command=${query.replace(/\s+/g, ' ')}`])
  }
} else if (parsed.command === 'materialize') {
  verifyRedirectIfPresentOrStop()
  mkdirSync('.wrangler', { recursive: true })
  const d1 = (extra: ReadonlyArray<string>) => {
    const result = spawnSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', STAGING.d1Name, '--remote', ...extra], {
      env: childEnv,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    if (result.status !== 0) process.exit(result.status ?? 1)
    return result.stdout
  }
  finish(
    materializeVia({
      execJson: (query) => JSON.parse(d1(['--json', `--command=${query}`])),
      execFile: (file) => void d1([`--file=${file}`, '--yes']),
      sqlFile: resolve('.wrangler/materialize-legacy-translations.sql'),
      sourceWins: parsed.sourceWins,
    }),
  )
}
