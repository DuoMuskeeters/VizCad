import { describe, expect, it } from 'vitest'
import {
  aggregateInvocations,
  CPU_BUDGETS,
  evaluateCpuMetrics,
  formatCpuReport,
  FREE_PLAN_CPU_LIMIT_MS,
  matchCpuBudget,
  normalizeRouteKey,
  parseStagingCpuArgs,
  QUERY_BY_STATUS,
  QUERY_WITH_ROUTE,
  queryStagingCpu,
  type FetchLike,
  type GraphqlResponse,
  usToMs,
} from './staging-cpu'
import { STAGING } from './stagingGuard'

describe('parseStagingCpuArgs', () => {
  it('defaults to 24 hours and human-readable output', () => {
    expect(parseStagingCpuArgs([])).toEqual({ ok: true, hours: 24, json: false })
  })

  it('accepts --hours, --minutes, and --json', () => {
    expect(parseStagingCpuArgs(['--hours=6', '--json'])).toEqual({ ok: true, hours: 6, json: true })
    expect(parseStagingCpuArgs(['--minutes=30'])).toEqual({ ok: true, hours: 0.5, json: false })
  })

  it('rejects invalid numbers, conflicting window flags, and unknown flags', () => {
    expect(parseStagingCpuArgs(['--hours=0'])).toEqual({ ok: false, error: expect.stringContaining('positive number') })
    expect(parseStagingCpuArgs(['--hours=-5'])).toEqual({ ok: false, error: expect.stringContaining('positive number') })
    expect(parseStagingCpuArgs(['--minutes=abc'])).toEqual({ ok: false, error: expect.stringContaining('positive number') })
    expect(parseStagingCpuArgs(['--hours=1', '--minutes=15'])).toEqual({
      ok: false,
      error: expect.stringContaining('not both'),
    })
    expect(parseStagingCpuArgs(['--worker=vizcad'])).toEqual({
      ok: false,
      error: expect.stringContaining('unsupported flag'),
    })
  })
})

describe('route normalization and budget matching', () => {
  it('keeps every configured budget under the Workers Free 10 ms ceiling', () => {
    for (const budget of CPU_BUDGETS) {
      expect(budget.maxP99Ms).toBeLessThanOrEqual(FREE_PLAN_CPU_LIMIT_MS)
      expect(budget.maxP50Ms).toBeLessThanOrEqual(budget.maxP99Ms)
    }
  })

  it('normalizes URLs, host-prefixed routes, query strings, trailing slashes, and cron events', () => {
    expect(normalizeRouteKey({ route: 'https://staging.viz-cad.com/api/health?x=1' })).toBe('/api/health')
    expect(normalizeRouteKey({ route: 'staging.viz-cad.com/pricing/' })).toBe('/pricing')
    expect(normalizeRouteKey({ route: '/' })).toBe('/')
    expect(normalizeRouteKey({ eventType: 'scheduled' })).toBe('scheduled')
    expect(normalizeRouteKey({ eventType: 'cron' })).toBe('scheduled')
    expect(normalizeRouteKey({})).toBe('*')
  })

  it('matches exact routes first, then longest wildcard prefix, then fallback *', () => {
    expect(matchCpuBudget('/api/health').pattern).toBe('/api/health')
    expect(matchCpuBudget('/api/auth/sign-in').pattern).toBe('/api/auth/*')
    expect(matchCpuBudget('/api/cms/posts').pattern).toBe('/api/cms/*')
    expect(matchCpuBudget('/api/app/files').pattern).toBe('/api/*')
    expect(matchCpuBudget('/blog/step-vs-iges').pattern).toBe('/blog/*')
    expect(matchCpuBudget('scheduled').pattern).toBe('scheduled')
    expect(matchCpuBudget('/unlisted-route').pattern).toBe('*')
  })

  it('converts microseconds to milliseconds', () => {
    expect(usToMs(1500)).toBe(1.5)
    expect(usToMs(10_000)).toBe(10)
  })
})

describe('aggregateInvocations and evaluateCpuMetrics', () => {
  it('aggregates multiple status buckets per route using worst-case quantiles and flags over-budget routes', () => {
    const groups = [
      {
        sum: { requests: 120, errors: 0 },
        quantiles: { cpuTimeP50: 400, cpuTimeP99: 1100 }, // 0.4 ms / 1.1 ms
        dimensions: { route: '/api/health', eventType: 'fetch', status: 'success' },
      },
      {
        sum: { requests: 80, errors: 1 },
        quantiles: { cpuTimeP50: 1500, cpuTimeP99: 4200 },
        dimensions: { route: '/pricing', eventType: 'fetch', status: 'success' },
      },
      {
        sum: { requests: 10, errors: 2 },
        quantiles: { cpuTimeP50: 2100, cpuTimeP99: 8600 }, // over /pricing 8 ms P99 budget
        dimensions: { route: '/pricing', eventType: 'fetch', status: 'scriptThrewException' },
      },
      {
        sum: { requests: 5, errors: 5 },
        quantiles: { cpuTimeP50: 3000, cpuTimeP99: 7500 }, // under 8 ms budget, but status=exceededCpu!
        dimensions: { route: '/api/app/scene', eventType: 'fetch', status: 'exceededCpu' },
      },
    ]

    const aggregated = aggregateInvocations(groups)
    const evaluated = evaluateCpuMetrics(aggregated)

    const pricing = evaluated.find((r) => r.route === '/pricing')
    expect(pricing).toMatchObject({
      requests: 90,
      errors: 3,
      cpuP50Ms: 2.1,
      cpuP99Ms: 8.6,
      overBudget: true,
      limitingFactor: 'route-p99-budget',
    })

    const scene = evaluated.find((r) => r.route === '/api/app/scene')
    expect(scene).toMatchObject({
      exceededCpuRequests: 5,
      overBudget: true,
      limitingFactor: 'exceededCpu',
    })

    const health = evaluated.find((r) => r.route === '/api/health')
    expect(health).toMatchObject({
      requests: 120,
      cpuP50Ms: 0.4,
      cpuP99Ms: 1.1,
      overBudget: false,
      limitingFactor: 'within-budget',
    })
  })
})

const jsonResponse = (body: GraphqlResponse, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('queryStagingCpu (injectable fetch, no real API calls)', () => {
  const SECRET_TOKEN = 'cf-secret-token-never-print-xyz'
  const SECRET_ACCOUNT = 'acct-secret-id-never-print-123'
  const FIXED_NOW = () => Date.parse('2026-12-17T12:00:00.000Z')

  it('passes when all routes are within budget and sends staging worker variables', async () => {
    const requests: Array<{ url: string; auth: string | null; body: { query: string; variables: Record<string, string> } }> = []
    const fetchFake: FetchLike = async (input, init) => {
      const headers = new Headers(init?.headers)
      requests.push({
        url: String(input),
        auth: headers.get('authorization'),
        body: JSON.parse(String(init?.body)) as { query: string; variables: Record<string, string> },
      })
      return jsonResponse({
        data: {
          viewer: {
            accounts: [
              {
                workersInvocationsAdaptive: [
                  {
                    sum: { requests: 200, errors: 0 },
                    quantiles: { cpuTimeP50: 350, cpuTimeP99: 950 },
                    dimensions: { route: '/api/health', eventType: 'fetch', status: 'success' },
                  },
                  {
                    sum: { requests: 40, errors: 0 },
                    quantiles: { cpuTimeP50: 1200, cpuTimeP99: 5400 },
                    dimensions: { route: '/', eventType: 'fetch', status: 'success' },
                  },
                  {
                    sum: { requests: 12, errors: 0 },
                    quantiles: { cpuTimeP50: 2100, cpuTimeP99: 6100 },
                    dimensions: { route: null, eventType: 'scheduled', status: 'success' },
                  },
                ],
              },
            ],
          },
        },
      })
    }

    const result = await queryStagingCpu({
      token: SECRET_TOKEN,
      accountId: SECRET_ACCOUNT,
      hours: 6,
      now: FIXED_NOW,
      fetch: fetchFake,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.report.ok).toBe(true)
    expect(result.report.worker).toBe(STAGING.worker)
    expect(result.report.granularity).toBe('route')
    expect(result.report.startIso).toBe('2026-12-17T06:00:00.000Z')
    expect(result.report.endIso).toBe('2026-12-17T12:00:00.000Z')
    expect(requests).toHaveLength(1)
    expect(requests[0]?.auth).toBe(`Bearer ${SECRET_TOKEN}`)
    expect(requests[0]?.body.query).toBe(QUERY_WITH_ROUTE)
    expect(requests[0]?.body.variables).toEqual({
      accountTag: SECRET_ACCOUNT,
      scriptName: STAGING.worker,
      datetimeStart: '2026-12-17T06:00:00.000Z',
      datetimeEnd: '2026-12-17T12:00:00.000Z',
    })

    const formatted = formatCpuReport(result.report)
    expect(formatted).toContain('OK: all 3 route(s) within CPU budget.')
    expect(formatted).not.toContain(SECRET_TOKEN)
    expect(formatted).not.toContain(SECRET_ACCOUNT)
  })

  it('flags routes exceeding budget and sets report.ok = false', async () => {
    const fetchFake: FetchLike = async () =>
      jsonResponse({
        data: {
          viewer: {
            accounts: [
              {
                workersInvocationsAdaptive: [
                  {
                    sum: { requests: 50, errors: 1 },
                    quantiles: { cpuTimeP50: 4200, cpuTimeP99: 10_400 }, // 10.4 ms >= 10 ms Free limit
                    dimensions: { route: '/api/auth/sign-in', eventType: 'fetch', status: 'success' },
                  },
                ],
              },
            ],
          },
        },
      })

    const result = await queryStagingCpu({
      token: SECRET_TOKEN,
      accountId: SECRET_ACCOUNT,
      hours: 24,
      now: FIXED_NOW,
      fetch: fetchFake,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.report.ok).toBe(false)
    expect(result.report.routes[0]).toMatchObject({
      route: '/api/auth/sign-in',
      overBudget: true,
      limitingFactor: 'free-plan-10ms',
    })
    const formatted = formatCpuReport(result.report)
    expect(formatted).toContain('FAIL: 1 route(s) over CPU budget')
    expect(formatted).toContain('/api/auth/sign-in')
    expect(formatted).not.toContain(SECRET_TOKEN)
    expect(formatted).not.toContain(SECRET_ACCOUNT)
  })

  it('falls back to status-level query when GraphQL schema rejects route/eventType dimensions', async () => {
    const queries: Array<string> = []
    const fetchFake: FetchLike = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { query: string }
      queries.push(body.query)
      if (queries.length === 1) {
        return jsonResponse({
          errors: [{ message: 'Cannot query field "route" on type "AccountWorkersInvocationsAdaptiveDimensions".' }],
        })
      }
      return jsonResponse({
        data: {
          viewer: {
            accounts: [
              {
                workersInvocationsAdaptive: [
                  {
                    sum: { requests: 300, errors: 0 },
                    quantiles: { cpuTimeP50: 1100, cpuTimeP99: 4800 },
                    dimensions: { status: 'success' },
                  },
                ],
              },
            ],
          },
        },
      })
    }

    const result = await queryStagingCpu({
      token: SECRET_TOKEN,
      accountId: SECRET_ACCOUNT,
      hours: 24,
      now: FIXED_NOW,
      fetch: fetchFake,
    })

    expect(queries).toEqual([QUERY_WITH_ROUTE, QUERY_BY_STATUS])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.report.ok).toBe(true)
    expect(result.report.granularity).toBe('status-fallback')
    expect(result.report.note).toContain('worker-wide status aggregate')
    expect(result.report.routes[0]?.route).toBe('*')
  })

  it('fails cleanly on missing env vars or API errors without leaking credentials', async () => {
    const neverFetch: FetchLike = async () => {
      throw new Error('should not fetch')
    }
    expect(await queryStagingCpu({ token: '', accountId: SECRET_ACCOUNT, hours: 1, fetch: neverFetch })).toEqual({
      ok: false,
      error: 'CLOUDFLARE_API_TOKEN is required',
    })
    expect(await queryStagingCpu({ token: SECRET_TOKEN, accountId: '', hours: 1, fetch: neverFetch })).toEqual({
      ok: false,
      error: 'CLOUDFLARE_ACCOUNT_ID is required',
    })

    const errResult = await queryStagingCpu({
      token: SECRET_TOKEN,
      accountId: SECRET_ACCOUNT,
      hours: 1,
      fetch: async () => new Response('unauthorized', { status: 401 }),
    })
    expect(errResult).toEqual({ ok: false, error: 'Cloudflare GraphQL API returned HTTP 401' })
    expect(JSON.stringify(errResult)).not.toContain(SECRET_TOKEN)
    expect(JSON.stringify(errResult)).not.toContain(SECRET_ACCOUNT)
  })
})
