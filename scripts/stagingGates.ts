/**
 * Pure argument parsing, gate orchestration, migration-list parsing, post-deploy smoke checks, and summary formatting
 * for scripts/staging.ts (V-F12). No process/filesystem I/O here so tests exercise every gate in-memory.
 */
import { STAGING } from './stagingGuard.ts'
import { STAGING_STACK } from './stagingStack.ts'

export const REQUIRED_BRANCH = 'rewrite'
/** Must match CACHE_STATUS_HEADER in src/server/services/EdgeCache.ts (verified in stagingGates.test.ts). */
export const CACHE_STATUS_HEADER = 'x-vizcad-cache'
export const STAGING_SITE_URL = STAGING_STACK.worker.vars.SITE_URL
export const SMOKE_HEALTH_PATH = '/api/health'
export const SMOKE_ROUTE_PATHS = ['/', '/pricing', '/sign-in'] as const
export const SMOKE_CACHE_PATH = '/faq'
export const CACHE_SETTLE_MS = 250

const ALCHEMY_PASSTHROUGH_FLAGS = new Set(['--adopt', '--yes', '--detailed'])
const DEPLOY_GATE_FLAGS = new Set(['--allow-dirty', '--allow-branch'])

export interface DeployGateFlags {
  readonly allowDirty: boolean
  readonly allowBranch: boolean
}

export type ParsedStagingCommand =
  | { readonly ok: true; readonly command: 'migrate' }
  | { readonly ok: true; readonly command: 'backfill' }
  | { readonly ok: true; readonly command: 'materialize'; readonly sourceWins: boolean }
  | { readonly ok: true; readonly command: 'plan'; readonly alchemyFlags: ReadonlyArray<string> }
  | {
      readonly ok: true
      readonly command: 'deploy'
      readonly gates: DeployGateFlags
      readonly yes: boolean
    }
  | {
      readonly ok: true
      readonly command: 'alchemy'
      readonly gates: DeployGateFlags
      readonly alchemyFlags: ReadonlyArray<string>
    }
  | { readonly ok: false; readonly error: string }

const unknownFlagsError = (unknown: ReadonlyArray<string>, allowed: ReadonlyArray<string>) =>
  `unsupported flag(s) ${unknown.join(' ')}; allowed: ${allowed.length === 0 ? '(none)' : allowed.join(' ')}`

export const parseStagingArgs = (argv: ReadonlyArray<string>): ParsedStagingCommand => {
  const [command, ...flags] = argv
  if (command === 'migrate' || command === 'backfill') {
    if (flags.length > 0) return { ok: false, error: unknownFlagsError(flags, []) }
    return { ok: true, command }
  }
  if (command === 'materialize') {
    const unknown = flags.filter((flag) => flag !== '--source-wins')
    if (unknown.length > 0) return { ok: false, error: unknownFlagsError(unknown, ['--source-wins']) }
    return { ok: true, command, sourceWins: flags.includes('--source-wins') }
  }
  if (command === 'plan') {
    const unknown = flags.filter((flag) => !ALCHEMY_PASSTHROUGH_FLAGS.has(flag))
    if (unknown.length > 0) return { ok: false, error: unknownFlagsError(unknown, [...ALCHEMY_PASSTHROUGH_FLAGS]) }
    if (flags.includes('--yes')) return { ok: false, error: '--yes has no meaning for plan' }
    return { ok: true, command, alchemyFlags: flags }
  }
  if (command === 'deploy') {
    const allowed = [...DEPLOY_GATE_FLAGS, '--yes']
    const unknown = flags.filter((flag) => !allowed.includes(flag))
    if (unknown.length > 0) return { ok: false, error: unknownFlagsError(unknown, allowed) }
    return {
      ok: true,
      command,
      gates: {
        allowDirty: flags.includes('--allow-dirty'),
        allowBranch: flags.includes('--allow-branch'),
      },
      yes: flags.includes('--yes'),
    }
  }
  if (command === 'alchemy') {
    const allowed = [...ALCHEMY_PASSTHROUGH_FLAGS, ...DEPLOY_GATE_FLAGS]
    const unknown = flags.filter((flag) => !allowed.includes(flag))
    if (unknown.length > 0) return { ok: false, error: unknownFlagsError(unknown, allowed) }
    return {
      ok: true,
      command,
      gates: {
        allowDirty: flags.includes('--allow-dirty'),
        allowBranch: flags.includes('--allow-branch'),
      },
      alchemyFlags: flags.filter((flag) => ALCHEMY_PASSTHROUGH_FLAGS.has(flag)),
    }
  }
  return { ok: false, error: 'usage: node scripts/staging.ts <migrate|deploy|plan|alchemy|backfill|materialize>' }
}

// Strip CSI ANSI escape sequences so colorized Wrangler output parses cleanly.
const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')

export type PendingMigrationsResult =
  | { readonly ok: true; readonly pending: ReadonlyArray<string> }
  | { readonly ok: false; readonly reason: string }

/**
 * Parses `wrangler d1 migrations list <db> --remote` stdout. Fail-closed: if Wrangler neither reports
 * "No migrations to apply" nor lists `.sql` files, returns `{ ok: false }` so an output format change
 * cannot silently bypass the gate.
 */
export const parsePendingMigrations = (stdout: string): PendingMigrationsResult => {
  const clean = stripAnsi(stdout)
  const pending: Array<string> = []
  const seen = new Set<string>()
  for (const match of clean.matchAll(/\b([^\s│|]+\.sql)\b/g)) {
    const name = match[1]
    if (name !== undefined && !seen.has(name)) {
      seen.add(name)
      pending.push(name)
    }
  }
  if (pending.length > 0) return { ok: true, pending }
  if (/no migrations to apply/i.test(clean)) return { ok: true, pending: [] }
  return { ok: false, reason: 'unexpected output from `wrangler d1 migrations list` (neither pending files nor "No migrations to apply")' }
}

export type GateName =
  | 'git'
  | 'check'
  | 'migrations'
  | 'build'
  | 'target'
  | 'deploy'
  | 'smoke:health'
  | 'smoke:routes'
  | 'smoke:cache'

export type GateStatus = 'pass' | 'fail' | 'skip'

export interface GateStepResult {
  readonly name: GateName
  readonly status: GateStatus
  readonly durationMs: number | null
  readonly detail: string
}

export interface DeployGateReport {
  readonly ok: boolean
  readonly mode: 'deploy' | 'alchemy'
  readonly siteUrl: string
  readonly steps: ReadonlyArray<GateStepResult>
}

export interface CommandOutcome {
  readonly ok: boolean
  readonly detail?: string
}

export interface CommandOutput {
  readonly ok: boolean
  readonly stdout: string
  readonly stderr?: string
}

export interface DeployGateOptions {
  readonly mode: 'deploy' | 'alchemy'
  readonly gates: DeployGateFlags
  readonly siteUrl?: string
  readonly alchemyFlags?: ReadonlyArray<string>
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface DeployGateDeps {
  readonly gitStatus: () => CommandOutput
  readonly gitBranch: () => CommandOutput
  readonly runCheck: () => CommandOutcome
  readonly listMigrations: () => CommandOutput
  readonly runBuild: () => CommandOutcome
  readonly checkAlchemyTarget?: () => CommandOutcome
  readonly runDeploy: () => CommandOutcome
  readonly fetch: FetchLike
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
}

interface StepOutcome {
  readonly ok: boolean
  readonly detail: string
}

const checkGitGate = (flags: DeployGateFlags, deps: DeployGateDeps): StepOutcome => {
  const status = deps.gitStatus()
  if (!status.ok) return { ok: false, detail: `git status failed${status.stderr ? `: ${status.stderr.trim()}` : ''}` }
  const dirtyLines = status.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const isDirty = dirtyLines.length > 0
  if (isDirty && !flags.allowDirty) {
    return {
      ok: false,
      detail: `working tree has ${dirtyLines.length} uncommitted change(s); commit/stash or pass --allow-dirty`,
    }
  }

  const branchOut = deps.gitBranch()
  if (!branchOut.ok) return { ok: false, detail: `git branch check failed${branchOut.stderr ? `: ${branchOut.stderr.trim()}` : ''}` }
  const branch = branchOut.stdout.trim()
  const wrongBranch = branch !== REQUIRED_BRANCH
  if (wrongBranch && !flags.allowBranch) {
    return {
      ok: false,
      detail: `current branch is "${branch}", expected "${REQUIRED_BRANCH}"; switch branch or pass --allow-branch`,
    }
  }

  const notes = [`branch=${branch}`, isDirty ? `dirty (${dirtyLines.length}, --allow-dirty)` : 'tree clean']
  if (wrongBranch) notes.push('--allow-branch')
  return { ok: true, detail: notes.join(', ') }
}

const checkMigrationsGate = (deps: DeployGateDeps): StepOutcome => {
  const out = deps.listMigrations()
  if (!out.ok) {
    return {
      ok: false,
      detail: `wrangler d1 migrations list ${STAGING.d1Name} --remote failed${out.stderr ? `: ${out.stderr.trim()}` : ''}`,
    }
  }
  const parsed = parsePendingMigrations(out.stdout)
  if (!parsed.ok) return { ok: false, detail: parsed.reason }
  if (parsed.pending.length > 0) {
    return {
      ok: false,
      detail: `${parsed.pending.length} pending on ${STAGING.d1Name}: ${parsed.pending.join(', ')} (apply with \`pnpm db:migrate:staging\`)`,
    }
  }
  return { ok: true, detail: `0 pending on ${STAGING.d1Name}` }
}

const safeFetch = async (fetchFn: FetchLike, url: string): Promise<{ readonly ok: true; readonly response: Response } | { readonly ok: false; readonly error: string }> => {
  try {
    const response = await fetchFn(url, { redirect: 'manual', headers: { accept: 'text/html,application/json' } })
    return { ok: true, response }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

const checkHealthSmoke = async (siteUrl: string, fetchFn: FetchLike): Promise<StepOutcome> => {
  const url = `${siteUrl}${SMOKE_HEALTH_PATH}`
  const res = await safeFetch(fetchFn, url)
  if (!res.ok) return { ok: false, detail: `${SMOKE_HEALTH_PATH} request failed: ${res.error}` }
  if (res.response.status !== 200) {
    return { ok: false, detail: `${SMOKE_HEALTH_PATH} returned HTTP ${res.response.status}, expected 200` }
  }
  let body: unknown
  try {
    body = await res.response.json()
  } catch {
    return { ok: false, detail: `${SMOKE_HEALTH_PATH} did not return valid JSON` }
  }
  if (typeof body !== 'object' || body === null || !('ok' in body) || body.ok !== true) {
    return { ok: false, detail: `${SMOKE_HEALTH_PATH} returned ${JSON.stringify(body)}, expected {"ok":true}` }
  }
  return { ok: true, detail: `${SMOKE_HEALTH_PATH} 200 {"ok":true}` }
}

const checkRoutesSmoke = async (siteUrl: string, fetchFn: FetchLike): Promise<StepOutcome> => {
  for (const path of SMOKE_ROUTE_PATHS) {
    const res = await safeFetch(fetchFn, `${siteUrl}${path}`)
    if (!res.ok) return { ok: false, detail: `${path} request failed: ${res.error}` }
    if (res.response.status !== 200) {
      return { ok: false, detail: `${path} returned HTTP ${res.response.status}, expected 200` }
    }
  }
  return { ok: true, detail: `${SMOKE_ROUTE_PATHS.join(', ')} -> 200` }
}

const checkEdgeCacheSmoke = async (
  siteUrl: string,
  fetchFn: FetchLike,
  sleep: (ms: number) => Promise<void>,
): Promise<StepOutcome> => {
  const url = `${siteUrl}${SMOKE_CACHE_PATH}`
  const first = await safeFetch(fetchFn, url)
  if (!first.ok) return { ok: false, detail: `${SMOKE_CACHE_PATH} (1st) failed: ${first.error}` }
  if (first.response.status !== 200) {
    return { ok: false, detail: `${SMOKE_CACHE_PATH} (1st) returned HTTP ${first.response.status}, expected 200` }
  }
  const firstHeader = first.response.headers.get(CACHE_STATUS_HEADER)
  if (firstHeader !== 'miss' && firstHeader !== 'hit') {
    return {
      ok: false,
      detail: `${SMOKE_CACHE_PATH} (1st) ${CACHE_STATUS_HEADER}=${JSON.stringify(firstHeader)}, expected "miss" or "hit"`,
    }
  }
  // Allow ctx.waitUntil(caches.default.put(...)) on a miss to complete before the second request.
  if (firstHeader === 'miss') await sleep(CACHE_SETTLE_MS)

  const second = await safeFetch(fetchFn, url)
  if (!second.ok) return { ok: false, detail: `${SMOKE_CACHE_PATH} (2nd) failed: ${second.error}` }
  if (second.response.status !== 200) {
    return { ok: false, detail: `${SMOKE_CACHE_PATH} (2nd) returned HTTP ${second.response.status}, expected 200` }
  }
  const secondHeader = second.response.headers.get(CACHE_STATUS_HEADER)
  if (secondHeader !== 'hit') {
    return {
      ok: false,
      detail: `${SMOKE_CACHE_PATH} (2nd) ${CACHE_STATUS_HEADER}=${JSON.stringify(secondHeader)}, expected "hit" (1st was "${firstHeader}")`,
    }
  }
  return { ok: true, detail: `${SMOKE_CACHE_PATH} ${CACHE_STATUS_HEADER}: ${firstHeader} -> ${secondHeader}` }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Runs every staging deploy gate in strict order, stopping at the first failure and marking later gates as skipped.
 */
export const runDeployGates = async (options: DeployGateOptions, deps: DeployGateDeps): Promise<DeployGateReport> => {
  const siteUrl = (options.siteUrl ?? STAGING_SITE_URL).replace(/\/+$/, '')
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? defaultSleep

  const deployLabel =
    options.mode === 'alchemy'
      ? `alchemy deploy --stage ${STAGING_STACK.stage}${options.alchemyFlags && options.alchemyFlags.length > 0 ? ` ${options.alchemyFlags.join(' ')}` : ''}`
      : 'wrangler deploy'

  const plan: Array<{ readonly name: GateName; readonly run: () => Promise<StepOutcome> | StepOutcome }> = [
    { name: 'git', run: () => checkGitGate(options.gates, deps) },
    {
      name: 'check',
      run: () => {
        const res = deps.runCheck()
        return { ok: res.ok, detail: res.detail ?? (res.ok ? 'pnpm check' : 'pnpm check failed') }
      },
    },
    { name: 'migrations', run: () => checkMigrationsGate(deps) },
    {
      name: 'build',
      run: () => {
        const res = deps.runBuild()
        return { ok: res.ok, detail: res.detail ?? (res.ok ? 'pnpm build + stagingGuard' : 'pnpm build failed') }
      },
    },
    ...(options.mode === 'alchemy' && deps.checkAlchemyTarget
      ? (() => {
          const checkTarget = deps.checkAlchemyTarget
          return [
            {
              name: 'target' as const,
              run: () => {
                const res = checkTarget()
                return { ok: res.ok, detail: res.detail ?? (res.ok ? `account + D1 ${STAGING.d1Name} verified` : 'alchemy target verification failed') }
              },
            },
          ]
        })()
      : []),
    {
      name: 'deploy',
      run: () => {
        const res = deps.runDeploy()
        return { ok: res.ok, detail: res.detail ?? (res.ok ? deployLabel : `${deployLabel} failed`) }
      },
    },
    { name: 'smoke:health', run: () => checkHealthSmoke(siteUrl, deps.fetch) },
    { name: 'smoke:routes', run: () => checkRoutesSmoke(siteUrl, deps.fetch) },
    { name: 'smoke:cache', run: () => checkEdgeCacheSmoke(siteUrl, deps.fetch, sleep) },
  ]

  const steps: Array<GateStepResult> = []
  let failed = false

  for (const step of plan) {
    if (failed) {
      steps.push({ name: step.name, status: 'skip', durationMs: null, detail: 'stopped after previous failure' })
      continue
    }
    const start = now()
    const outcome = await step.run()
    const durationMs = Math.max(0, now() - start)
    steps.push({
      name: step.name,
      status: outcome.ok ? 'pass' : 'fail',
      durationMs,
      detail: outcome.detail,
    })
    if (!outcome.ok) failed = true
  }

  return { ok: !failed, mode: options.mode, siteUrl, steps }
}

const formatDuration = (ms: number | null): string => (ms === null ? '-' : `${(ms / 1000).toFixed(1)}s`)

export const formatSummaryTable = (report: DeployGateReport): string => {
  const header = `Staging deploy summary (${report.mode} -> ${report.siteUrl})`
  const cols = [
    ['Gate', 'Status', 'Duration', 'Detail'],
    ['------------', '------', '--------', '--------------------------------------------------'],
    ...report.steps.map((step) => [
      step.name,
      step.status.toUpperCase(),
      formatDuration(step.durationMs),
      step.detail,
    ]),
  ]
  const lines = cols.map(
    ([gate, status, duration, detail]) =>
      `${(gate ?? '').padEnd(12)}  ${(status ?? '').padEnd(6)}  ${(duration ?? '').padStart(8)}  ${detail ?? ''}`,
  )
  return [header, ...lines].join('\n')
}
