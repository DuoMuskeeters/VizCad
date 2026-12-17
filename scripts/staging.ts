/**
 * The only way to run remote commands against staging (D18: the orchestrator deploys by hand).
 *   node scripts/staging.ts migrate   apply drizzle/ migrations to D1 vizcad-staging
 *   node scripts/staging.ts deploy    build and deploy Worker vizcad-rewrite (Wrangler)
 *   node scripts/staging.ts plan [--adopt]
 *                                     build, then `alchemy plan` for the staging stack (alchemy.run.ts; nothing applied)
 *   node scripts/staging.ts alchemy [--adopt] [--yes]
 *                                     build, then `alchemy deploy` for the staging stack (docs/13-infra-alchemy.md)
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

const stop = (message: string): never => {
  console.error(`staging: ${message}`)
  return process.exit(1)
}

const REDIRECT = resolve('.wrangler/deploy/config.json')

/** The config Wrangler reads from this directory: the build redirect if present, else wrangler.jsonc. */
const redirectTarget = () => {
  if (!existsSync(REDIRECT)) return null
  const { configPath } = JSON.parse(readFileSync(REDIRECT, 'utf8')) as { configPath?: string }
  return configPath ? resolve(dirname(REDIRECT), configPath) : stop(`${REDIRECT} has no configPath`)
}

const verify = (path: string) => {
  const problems = checkStagingConfig(JSON.parse(readFileSync(path, 'utf8')))
  if (problems.length > 0) stop(`refusing to continue, ${path} does not target staging:\n  - ${problems.join('\n  - ')}`)
}

/** Builds the Worker and checks the config the build produced targets staging (shared by Wrangler and Alchemy deploys). */
const buildStaging = () => {
  run(['vite', 'build'])
  run(['node', 'scripts/checkMarketingJs.ts'])
  run(['node', 'scripts/checkBundles.ts'])
  const target = redirectTarget()
  const expected = resolve('dist/server/wrangler.json')
  if (target !== expected) stop(`build redirect points to ${String(target)}, expected ${expected}`)
  verify(expected)
}

/** Flags passed through to the Alchemy CLI; anything else is refused so a typo cannot change the target. */
const ALCHEMY_FLAGS = new Set(['--adopt', '--yes', '--detailed'])
const alchemyFlags = () => {
  const flags = process.argv.slice(3)
  const unknown = flags.filter((flag) => !ALCHEMY_FLAGS.has(flag))
  if (unknown.length > 0) stop(`unsupported flag(s) ${unknown.join(' ')}; allowed: ${[...ALCHEMY_FLAGS].join(' ')}`)
  return flags
}

/**
 * Alchemy picks the account from the environment and finds D1 by name, so without local state a wrong account or a
 * missing `vizcad-staging` would create a fresh empty database. Refuse unless both point at the known staging ones.
 */
const checkAlchemyTarget = () => {
  const account = childEnv['CLOUDFLARE_ACCOUNT_ID']
  if (account !== STAGING.accountId) stop(`CLOUDFLARE_ACCOUNT_ID must be the staging account ${STAGING.accountId}`)
  const result = spawnSync('pnpm', ['exec', 'wrangler', 'd1', 'info', STAGING.d1Name, '--json'], {
    env: childEnv,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  if (result.status !== 0) stop(`could not read D1 ${STAGING.d1Name}; refusing to let Alchemy create it`)
  const info = JSON.parse(result.stdout) as { uuid?: unknown }
  if (info.uuid !== STAGING.d1Id) stop(`D1 ${STAGING.d1Name} has id ${String(info.uuid)}, expected ${STAGING.d1Id}`)
}

const command = process.argv[2]
if (command === 'migrate') {
  const target = redirectTarget()
  if (target) verify(target)
  run(['wrangler', 'd1', 'migrations', 'apply', STAGING.d1Name, '--remote'])
} else if (command === 'deploy') {
  buildStaging()
  run(['wrangler', 'deploy'])
} else if (command === 'plan' || command === 'alchemy') {
  const flags = alchemyFlags()
  if (command === 'plan' && flags.includes('--yes')) stop('--yes has no meaning for plan')
  checkAlchemyTarget()
  buildStaging()
  run(['alchemy', command === 'plan' ? 'plan' : 'deploy', 'alchemy.run.ts', '--stage', STAGING_STACK.stage, ...flags])
} else if (command === 'backfill') {
  const target = redirectTarget()
  if (target) verify(target)
  mkdirSync('.wrangler', { recursive: true })
  const file = resolve('.wrangler/backfill-personal-workspaces.sql')
  writeFileSync(file, `${backfillStatements.join('\n\n')}\n`)
  run(['wrangler', 'd1', 'execute', STAGING.d1Name, '--remote', `--file=${file}`])
  for (const [name, query] of Object.entries(verifyQueries)) {
    console.log(`verify: ${name}`)
    run(['wrangler', 'd1', 'execute', STAGING.d1Name, '--remote', `--command=${query.replace(/\s+/g, ' ')}`])
  }
} else if (command === 'materialize') {
  const target = redirectTarget()
  if (target) verify(target)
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
      sourceWins: process.argv.includes('--source-wins'),
    }),
  )
} else {
  stop('usage: node scripts/staging.ts <migrate|deploy|plan|alchemy|backfill|materialize>')
}
