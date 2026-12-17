/**
 * Queries Cloudflare GraphQL Analytics (`workersInvocationsAdaptive`) for the staging Worker `vizcad-rewrite`
 * (V-F1, docs/reviews/2026-12-07/review-4-viewer-perf-infra.md) and checks per-route cpuTimeP99 / cpuTimeP50
 * against the Free-plan 10 ms CPU budget table.
 *
 * Usage:
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... pnpm staging:cpu [--hours=24 | --minutes=60] [--json]
 *
 * Credentials are read only from environment variables and are never printed to stdout, stderr, or error messages.
 * Exits 1 when any route exceeds its P99 CPU budget or reports any `exceededCpu` invocation.
 */
import { pathToFileURL } from 'node:url'
import { STAGING } from './stagingGuard.ts'

export const GRAPHQL_ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql'
export const FREE_PLAN_CPU_LIMIT_MS = 10
export const DEFAULT_WINDOW_HOURS = 24

export interface CpuBudget {
  readonly pattern: string
  readonly maxP99Ms: number
  readonly maxP50Ms: number
  readonly note: string
}

/**
 * Per-route CPU budgets for the staging Worker (`vizcad-rewrite`).
 * Cloudflare Workers Free enforces a hard 10 ms CPU limit per invocation; budgets keep headroom below 10 ms.
 */
export const CPU_BUDGETS: ReadonlyArray<CpuBudget> = [
  { pattern: '/api/health', maxP99Ms: 2, maxP50Ms: 1, note: 'D1 select 1 only (no Effect/router)' },
  { pattern: '/', maxP99Ms: 8, maxP50Ms: 2, note: 'edge cache hit <1 ms, miss <= 8 ms (docs/12 §7.1)' },
  { pattern: '/pricing', maxP99Ms: 8, maxP50Ms: 2, note: 'edge-cached marketing page' },
  { pattern: '/faq', maxP99Ms: 8, maxP50Ms: 2, note: 'edge-cached marketing page' },
  { pattern: '/contact', maxP99Ms: 8, maxP50Ms: 2, note: 'edge-cached marketing page' },
  { pattern: '/blog/*', maxP99Ms: 8, maxP50Ms: 3, note: 'edge-cached blog SSR (pre-rendered HTML)' },
  { pattern: '/api/auth/*', maxP99Ms: 9, maxP50Ms: 5, note: 'better-auth + PBKDF2 / legacy scrypt (docs/08)' },
  { pattern: '/api/cms/*', maxP99Ms: 9, maxP50Ms: 4, note: 'CMS admin endpoints' },
  { pattern: '/api/*', maxP99Ms: 8, maxP50Ms: 4, note: 'app and sharing API endpoints' },
  { pattern: '/s/*', maxP99Ms: 8, maxP50Ms: 3, note: 'public share viewer and delivery' },
  { pattern: 'scheduled', maxP99Ms: 8, maxP50Ms: 4, note: 'cron triggers HOURLY/DAILY/PURGE (V-F2)' },
  { pattern: '*', maxP99Ms: 8, maxP50Ms: 4, note: 'default Free-plan safety ceiling (hard limit 10 ms)' },
]

export const QUERY_WITH_ROUTE = `
query StagingWorkerCpuByRoute($accountTag: String!, $scriptName: String!, $datetimeStart: Time!, $datetimeEnd: Time!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      workersInvocationsAdaptive(
        limit: 1000
        filter: { scriptName: $scriptName, datetime_geq: $datetimeStart, datetime_leq: $datetimeEnd }
      ) {
        sum {
          requests
          errors
          subrequests
        }
        quantiles {
          cpuTimeP50
          cpuTimeP99
        }
        dimensions {
          route
          eventType
          status
        }
      }
    }
  }
}
`.trim()

export const QUERY_BY_STATUS = `
query StagingWorkerCpuByStatus($accountTag: String!, $scriptName: String!, $datetimeStart: Time!, $datetimeEnd: Time!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      workersInvocationsAdaptive(
        limit: 1000
        filter: { scriptName: $scriptName, datetime_geq: $datetimeStart, datetime_leq: $datetimeEnd }
      ) {
        sum {
          requests
          errors
          subrequests
        }
        quantiles {
          cpuTimeP50
          cpuTimeP99
        }
        dimensions {
          status
        }
      }
    }
  }
}
`.trim()

export type ParsedCpuArgs =
  | { readonly ok: true; readonly hours: number; readonly json: boolean }
  | { readonly ok: false; readonly error: string }

const parsePositiveNumber = (raw: string, flag: string): number | string => {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return `${flag} must be a positive number, got ${JSON.stringify(raw)}`
  return value
}

export const parseStagingCpuArgs = (argv: ReadonlyArray<string>): ParsedCpuArgs => {
  let hours: number | undefined
  let minutes: number | undefined
  let json = false

  for (const arg of argv) {
    if (arg === '--json') {
      json = true
    } else if (arg.startsWith('--hours=')) {
      const parsed = parsePositiveNumber(arg.slice('--hours='.length), '--hours')
      if (typeof parsed === 'string') return { ok: false, error: parsed }
      hours = parsed
    } else if (arg.startsWith('--minutes=')) {
      const parsed = parsePositiveNumber(arg.slice('--minutes='.length), '--minutes')
      if (typeof parsed === 'string') return { ok: false, error: parsed }
      minutes = parsed
    } else {
      return { ok: false, error: `unsupported flag ${arg}; usage: pnpm staging:cpu [--hours=24 | --minutes=60] [--json]` }
    }
  }

  if (hours !== undefined && minutes !== undefined) {
    return { ok: false, error: 'pass either --hours or --minutes, not both' }
  }

  return { ok: true, hours: minutes !== undefined ? minutes / 60 : (hours ?? DEFAULT_WINDOW_HOURS), json }
}

/** Converts Cloudflare GraphQL CPU microseconds to milliseconds. */
export const usToMs = (microseconds: number): number => microseconds / 1000

/** Normalizes a Cloudflare route or URL string into a route key (`/` or `/api/health` or `scheduled`). */
export const normalizeRouteKey = (dimensions?: {
  readonly route?: string | null
  readonly eventType?: string | null
}): string => {
  const eventType = dimensions?.eventType?.trim().toLowerCase()
  if (eventType === 'scheduled' || eventType === 'cron') return 'scheduled'

  const rawRoute = dimensions?.route?.trim()
  if (rawRoute && rawRoute.length > 0) {
    let path = rawRoute
    if (/^https?:\/\//i.test(path)) {
      try {
        path = new URL(path).pathname
      } catch {
        // Keep raw value if URL parsing fails.
      }
    } else if (!path.startsWith('/')) {
      // Handle host-prefixed route patterns like `staging.viz-cad.com/api/*`.
      const slash = path.indexOf('/')
      if (slash >= 0) path = path.slice(slash)
    }
    const queryIdx = path.indexOf('?')
    if (queryIdx >= 0) path = path.slice(0, queryIdx)
    if (path.length > 1) path = path.replace(/\/+$/, '')
    return path || '/'
  }

  if (eventType && eventType !== 'fetch') return eventType
  return '*'
}

/** Matches a normalized route key against the budget table (exact match, then longest wildcard prefix, then `*`). */
export const matchCpuBudget = (route: string, budgets: ReadonlyArray<CpuBudget> = CPU_BUDGETS): CpuBudget => {
  const exact = budgets.find((b) => b.pattern === route)
  if (exact) return exact

  let bestWildcard: CpuBudget | undefined
  let bestPrefixLen = -1
  for (const budget of budgets) {
    if (!budget.pattern.endsWith('/*')) continue
    const prefix = budget.pattern.slice(0, -1) // e.g. `/api/auth/`
    const bare = budget.pattern.slice(0, -2) // e.g. `/api/auth`
    if ((route === bare || route.startsWith(prefix)) && prefix.length > bestPrefixLen) {
      bestWildcard = budget
      bestPrefixLen = prefix.length
    }
  }
  if (bestWildcard) return bestWildcard

  const fallback = budgets.find((b) => b.pattern === '*')
  if (fallback) return fallback
  return { pattern: '*', maxP99Ms: 8, maxP50Ms: 4, note: 'default Free-plan safety ceiling' }
}

export interface RawInvocationGroup {
  readonly sum?: {
    readonly requests?: number
    readonly errors?: number
    readonly subrequests?: number
  }
  readonly quantiles?: {
    readonly cpuTimeP50?: number
    readonly cpuTimeP99?: number
  }
  readonly dimensions?: {
    readonly route?: string | null
    readonly eventType?: string | null
    readonly status?: string | null
  }
}

export interface GraphqlResponse {
  readonly data?: {
    readonly viewer?: {
      readonly accounts?: ReadonlyArray<{
        readonly workersInvocationsAdaptive?: ReadonlyArray<RawInvocationGroup>
      }>
    }
  }
  readonly errors?: ReadonlyArray<{ readonly message?: string }>
}

export interface RouteCpuMetrics {
  readonly route: string
  readonly requests: number
  readonly errors: number
  readonly exceededCpuRequests: number
  readonly cpuP50Ms: number
  readonly cpuP99Ms: number
  readonly statuses: Readonly<Record<string, number>>
}

export interface RouteCpuEvaluation extends RouteCpuMetrics {
  readonly budget: CpuBudget
  readonly overBudget: boolean
  readonly limitingFactor: 'within-budget' | 'route-p99-budget' | 'free-plan-10ms' | 'exceededCpu'
}

export interface StagingCpuReport {
  readonly ok: boolean
  readonly worker: string
  readonly windowHours: number
  readonly startIso: string
  readonly endIso: string
  readonly granularity: 'route' | 'status-fallback'
  readonly routes: ReadonlyArray<RouteCpuEvaluation>
  readonly totalRequests: number
  readonly totalErrors: number
  readonly totalExceededCpu: number
  readonly note?: string
}

/**
 * Parses and aggregates `workersInvocationsAdaptive` groups by normalized route.
 * When multiple status/time buckets exist for a route, requests/errors are summed and P50/P99 take the worst-case
 * bucket maximum (never averaging percentiles).
 */
export const aggregateInvocations = (groups: ReadonlyArray<RawInvocationGroup>): ReadonlyArray<RouteCpuMetrics> => {
  const byRoute = new Map<
    string,
    {
      requests: number
      errors: number
      exceededCpuRequests: number
      cpuP50Ms: number
      cpuP99Ms: number
      statuses: Record<string, number>
    }
  >()

  for (const group of groups) {
    const route = normalizeRouteKey(group.dimensions)
    const requests = Number(group.sum?.requests ?? 0)
    const errors = Number(group.sum?.errors ?? 0)
    const p50Ms = usToMs(Number(group.quantiles?.cpuTimeP50 ?? 0))
    const p99Ms = usToMs(Number(group.quantiles?.cpuTimeP99 ?? 0))
    const status = group.dimensions?.status?.trim() || 'unknown'

    const current = byRoute.get(route) ?? {
      requests: 0,
      errors: 0,
      exceededCpuRequests: 0,
      cpuP50Ms: 0,
      cpuP99Ms: 0,
      statuses: {},
    }

    current.requests += requests
    current.errors += errors
    if (status === 'exceededCpu') current.exceededCpuRequests += requests
    current.cpuP50Ms = Math.max(current.cpuP50Ms, p50Ms)
    current.cpuP99Ms = Math.max(current.cpuP99Ms, p99Ms)
    current.statuses[status] = (current.statuses[status] ?? 0) + requests
    byRoute.set(route, current)
  }

  return [...byRoute.entries()]
    .map(([route, m]): RouteCpuMetrics => ({ route, ...m }))
    .sort((a, b) => b.cpuP99Ms - a.cpuP99Ms || b.requests - a.requests || a.route.localeCompare(b.route))
}

export const evaluateCpuMetrics = (
  metrics: ReadonlyArray<RouteCpuMetrics>,
  budgets: ReadonlyArray<CpuBudget> = CPU_BUDGETS,
): ReadonlyArray<RouteCpuEvaluation> =>
  metrics.map((m) => {
    const budget = matchCpuBudget(m.route, budgets)
    let limitingFactor: RouteCpuEvaluation['limitingFactor'] = 'within-budget'
    if (m.exceededCpuRequests > 0) {
      limitingFactor = 'exceededCpu'
    } else if (m.cpuP99Ms >= FREE_PLAN_CPU_LIMIT_MS) {
      limitingFactor = 'free-plan-10ms'
    } else if (m.cpuP99Ms > budget.maxP99Ms) {
      limitingFactor = 'route-p99-budget'
    }
    return {
      ...m,
      budget,
      overBudget: limitingFactor !== 'within-budget',
      limitingFactor,
    }
  })

const isUnknownDimensionFieldError = (errors: ReadonlyArray<{ readonly message?: string }>): boolean =>
  errors.some((e) => /cannot query field\s+"(?:route|eventType)"|unknown field\s+"?(?:route|eventType)"?/i.test(e.message ?? ''))

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface QueryStagingCpuOptions {
  readonly token: string
  readonly accountId: string
  readonly hours: number
  readonly now?: () => number
  readonly fetch: FetchLike
  readonly budgets?: ReadonlyArray<CpuBudget>
  readonly endpoint?: string
}

export type QueryStagingCpuResult =
  | { readonly ok: true; readonly report: StagingCpuReport }
  | { readonly ok: false; readonly error: string }

const postGraphql = async (
  fetchFn: FetchLike,
  endpoint: string,
  token: string,
  query: string,
  variables: Readonly<Record<string, string>>,
): Promise<{ readonly ok: true; readonly payload: GraphqlResponse } | { readonly ok: false; readonly error: string }> => {
  let response: Response
  try {
    response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    })
  } catch (err) {
    return { ok: false, error: `Cloudflare GraphQL request failed: ${err instanceof Error ? err.message : String(err)}` }
  }
  if (!response.ok) {
    return { ok: false, error: `Cloudflare GraphQL API returned HTTP ${response.status}` }
  }
  try {
    const payload = (await response.json()) as GraphqlResponse
    return { ok: true, payload }
  } catch {
    return { ok: false, error: 'Cloudflare GraphQL API returned invalid JSON' }
  }
}

/**
 * Fetches staging Worker (`vizcad-rewrite`) CPU analytics from Cloudflare GraphQL and evaluates them against budgets.
 * Never includes credentials (`token`, `accountId`) in errors or returned reports.
 */
export const queryStagingCpu = async (options: QueryStagingCpuOptions): Promise<QueryStagingCpuResult> => {
  if (!options.token.trim()) return { ok: false, error: 'CLOUDFLARE_API_TOKEN is required' }
  if (!options.accountId.trim()) return { ok: false, error: 'CLOUDFLARE_ACCOUNT_ID is required' }

  const endpoint = options.endpoint ?? GRAPHQL_ENDPOINT
  const endMs = (options.now ?? (() => Date.now()))()
  const startMs = endMs - Math.round(options.hours * 3600 * 1000)
  const startIso = new Date(startMs).toISOString()
  const endIso = new Date(endMs).toISOString()
  const variables = {
    accountTag: options.accountId,
    scriptName: STAGING.worker,
    datetimeStart: startIso,
    datetimeEnd: endIso,
  }

  let granularity: StagingCpuReport['granularity'] = 'route'
  let note: string | undefined
  let res = await postGraphql(options.fetch, endpoint, options.token, QUERY_WITH_ROUTE, variables)
  if (!res.ok) return res

  if (res.payload.errors && res.payload.errors.length > 0) {
    if (isUnknownDimensionFieldError(res.payload.errors)) {
      granularity = 'status-fallback'
      note = 'workersInvocationsAdaptive on this schema does not expose route/eventType dimensions; showing worker-wide status aggregate'
      res = await postGraphql(options.fetch, endpoint, options.token, QUERY_BY_STATUS, variables)
      if (!res.ok) return res
    }
  }

  if (res.payload.errors && res.payload.errors.length > 0) {
    const messages = res.payload.errors.map((e) => e.message ?? 'unknown GraphQL error').join('; ')
    return { ok: false, error: `Cloudflare GraphQL error: ${messages}` }
  }

  const accounts = res.payload.data?.viewer?.accounts
  if (!Array.isArray(accounts)) {
    return { ok: false, error: 'Cloudflare GraphQL response missing viewer.accounts' }
  }
  const groups = accounts.flatMap((account) => account.workersInvocationsAdaptive ?? [])
  const aggregated = aggregateInvocations(groups)
  const evaluated = evaluateCpuMetrics(aggregated, options.budgets ?? CPU_BUDGETS)

  const totalRequests = evaluated.reduce((sum, r) => sum + r.requests, 0)
  const totalErrors = evaluated.reduce((sum, r) => sum + r.errors, 0)
  const totalExceededCpu = evaluated.reduce((sum, r) => sum + r.exceededCpuRequests, 0)
  const ok = evaluated.every((r) => !r.overBudget)

  return {
    ok: true,
    report: {
      ok,
      worker: STAGING.worker,
      windowHours: options.hours,
      startIso,
      endIso,
      granularity,
      routes: evaluated,
      totalRequests,
      totalErrors,
      totalExceededCpu,
      ...(note ? { note } : {}),
    },
  }
}

const fmtMs = (ms: number) => `${ms.toFixed(2)} ms`
const fmtSpread = (p50: number, p99: number) => (p50 > 0 ? `${(p99 / p50).toFixed(1)}x` : '-')

export const formatCpuReport = (report: StagingCpuReport): string => {
  const lines: Array<string> = [
    `Staging Worker CPU (${report.worker}) · last ${report.windowHours}h (${report.startIso} -> ${report.endIso})`,
    `Free plan hard limit: ${FREE_PLAN_CPU_LIMIT_MS} ms/request · totals: ${report.totalRequests} req, ${report.totalErrors} err, ${report.totalExceededCpu} exceededCpu`,
  ]
  if (report.note) lines.push(`Note: ${report.note}`)

  if (report.routes.length === 0) {
    lines.push('No invocations recorded in this window.')
    return lines.join('\n')
  }

  lines.push('')
  lines.push(
    `${'Status'.padEnd(6)}  ${'Route'.padEnd(20)}  ${'Runs'.padStart(7)}  ${'P50'.padStart(9)}  ${'P99'.padStart(9)}  ${'Budget'.padStart(9)}  ${'Spread'.padStart(7)}  Limiting factor`,
  )
  lines.push(
    `${'------'.padEnd(6)}  ${'--------------------'.padEnd(20)}  ${'-------'.padStart(7)}  ${'---------'.padStart(9)}  ${'---------'.padStart(9)}  ${'---------'.padStart(9)}  ${'-------'.padStart(7)}  ---------------`,
  )

  for (const row of report.routes) {
    const status = row.overBudget ? 'OVER' : 'OK'
    lines.push(
      `${status.padEnd(6)}  ${row.route.padEnd(20)}  ${String(row.requests).padStart(7)}  ${fmtMs(row.cpuP50Ms).padStart(9)}  ${fmtMs(row.cpuP99Ms).padStart(9)}  ${fmtMs(row.budget.maxP99Ms).padStart(9)}  ${fmtSpread(row.cpuP50Ms, row.cpuP99Ms).padStart(7)}  ${row.limitingFactor}`,
    )
  }

  const over = report.routes.filter((r) => r.overBudget)
  lines.push('')
  if (over.length > 0) {
    lines.push(`FAIL: ${over.length} route(s) over CPU budget: ${over.map((r) => `${r.route} (P99 ${fmtMs(r.cpuP99Ms)} vs ${fmtMs(r.budget.maxP99Ms)}, ${r.limitingFactor})`).join(', ')}`)
  } else {
    lines.push(`OK: all ${report.routes.length} route(s) within CPU budget.`)
  }
  return lines.join('\n')
}

const main = async () => {
  const parsed = parseStagingCpuArgs(process.argv.slice(2))
  if (!parsed.ok) {
    console.error(`staging-cpu: ${parsed.error}`)
    process.exitCode = 1
    return
  }

  const token = process.env['CLOUDFLARE_API_TOKEN'] ?? ''
  const accountId = process.env['CLOUDFLARE_ACCOUNT_ID'] ?? ''
  const result = await queryStagingCpu({
    token,
    accountId,
    hours: parsed.hours,
    fetch: (input, init) => globalThis.fetch(input, init),
  })

  if (!result.ok) {
    console.error(`staging-cpu: ${result.error}`)
    process.exitCode = 1
    return
  }

  console.log(parsed.json ? JSON.stringify(result.report, null, 2) : formatCpuReport(result.report))
  if (!result.report.ok) process.exitCode = 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
