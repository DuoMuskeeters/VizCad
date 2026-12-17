import { describe, expect, it } from 'vitest'
import { CACHE_STATUS_HEADER as EDGE_CACHE_STATUS_HEADER } from '../src/server/services/EdgeCache'
import {
  CACHE_SETTLE_MS,
  CACHE_STATUS_HEADER,
  type DeployGateDeps,
  type DeployGateOptions,
  formatSummaryTable,
  parsePendingMigrations,
  parseStagingArgs,
  REQUIRED_BRANCH,
  runDeployGates,
  SMOKE_CACHE_PATH,
  SMOKE_HEALTH_PATH,
  SMOKE_ROUTE_PATHS,
} from './stagingGates'

describe('EdgeCache contract', () => {
  it('uses the same cache status header as src/server/services/EdgeCache.ts', () => {
    expect(CACHE_STATUS_HEADER).toBe(EDGE_CACHE_STATUS_HEADER)
  })
})

describe('parseStagingArgs', () => {
  it('parses alchemy deploy with passthrough and gate override flags', () => {
    expect(parseStagingArgs(['alchemy', '--yes', '--adopt', '--allow-dirty', '--allow-branch'])).toEqual({
      ok: true,
      command: 'alchemy',
      gates: { allowDirty: true, allowBranch: true },
      alchemyFlags: ['--yes', '--adopt'],
    })
  })

  it('keeps --yes behavior for alchemy without gate overrides', () => {
    expect(parseStagingArgs(['alchemy', '--yes'])).toEqual({
      ok: true,
      command: 'alchemy',
      gates: { allowDirty: false, allowBranch: false },
      alchemyFlags: ['--yes'],
    })
  })

  it('parses wrangler deploy with gate overrides and --yes', () => {
    expect(parseStagingArgs(['deploy', '--allow-branch', '--yes'])).toEqual({
      ok: true,
      command: 'deploy',
      gates: { allowDirty: false, allowBranch: true },
      yes: true,
    })
  })

  it('parses plan and rejects --yes', () => {
    expect(parseStagingArgs(['plan', '--adopt', '--detailed'])).toEqual({
      ok: true,
      command: 'plan',
      alchemyFlags: ['--adopt', '--detailed'],
    })
    expect(parseStagingArgs(['plan', '--yes'])).toEqual({ ok: false, error: '--yes has no meaning for plan' })
  })

  it('parses migrate, backfill, and materialize', () => {
    expect(parseStagingArgs(['migrate'])).toEqual({ ok: true, command: 'migrate' })
    expect(parseStagingArgs(['backfill'])).toEqual({ ok: true, command: 'backfill' })
    expect(parseStagingArgs(['materialize'])).toEqual({ ok: true, command: 'materialize', sourceWins: false })
    expect(parseStagingArgs(['materialize', '--source-wins'])).toEqual({ ok: true, command: 'materialize', sourceWins: true })
  })

  it('rejects unknown flags and unknown commands', () => {
    expect(parseStagingArgs(['alchemy', '--stage', 'production'])).toEqual({
      ok: false,
      error: expect.stringContaining('unsupported flag(s) --stage production'),
    })
    expect(parseStagingArgs(['deploy', '--env', 'production'])).toEqual({
      ok: false,
      error: expect.stringContaining('unsupported flag(s) --env production'),
    })
    expect(parseStagingArgs(['migrate', '--force'])).toEqual({
      ok: false,
      error: expect.stringContaining('unsupported flag(s) --force'),
    })
    expect(parseStagingArgs([])).toEqual({ ok: false, error: expect.stringContaining('usage:') })
    expect(parseStagingArgs(['destroy'])).toEqual({ ok: false, error: expect.stringContaining('usage:') })
  })
})

describe('parsePendingMigrations', () => {
  it('accepts Wrangler clean output (with emoji and ANSI)', () => {
    expect(parsePendingMigrations('\u001b[32m✅ No migrations to apply!\u001b[0m\n')).toEqual({ ok: true, pending: [] })
  })

  it('extracts pending migration filenames from Wrangler table output', () => {
    const out = [
      'Migrations to be applied:',
      '┌───────────────────────────────────────┐',
      '│ Name                                  │',
      '├───────────────────────────────────────┤',
      '│ 0017_add_derivative_columns.sql       │',
      '│ 0018_add_cron_runs.sql                │',
      '└───────────────────────────────────────┘',
    ].join('\n')
    expect(parsePendingMigrations(out)).toEqual({
      ok: true,
      pending: ['0017_add_derivative_columns.sql', '0018_add_cron_runs.sql'],
    })
  })

  it('fails closed on empty or unrecognized output', () => {
    expect(parsePendingMigrations('')).toEqual({ ok: false, reason: expect.stringContaining('unexpected output') })
    expect(parsePendingMigrations('wrangler 4.166.0\n')).toEqual({ ok: false, reason: expect.stringContaining('unexpected output') })
  })
})

const makeHappyDeps = (calls: Array<string>, overrides: Partial<DeployGateDeps> = {}): DeployGateDeps => {
  let cacheRequests = 0
  let clock = 1000
  return {
    gitStatus: () => {
      calls.push('git:status')
      return { ok: true, stdout: '' }
    },
    gitBranch: () => {
      calls.push('git:branch')
      return { ok: true, stdout: `${REQUIRED_BRANCH}\n` }
    },
    runCheck: () => {
      calls.push('check')
      return { ok: true }
    },
    listMigrations: () => {
      calls.push('migrations')
      return { ok: true, stdout: '✅ No migrations to apply!\n' }
    },
    runBuild: () => {
      calls.push('build')
      return { ok: true }
    },
    checkAlchemyTarget: () => {
      calls.push('target')
      return { ok: true }
    },
    runDeploy: () => {
      calls.push('deploy')
      return { ok: true }
    },
    fetch: async (input) => {
      const url = new URL(String(input))
      calls.push(`fetch:${url.pathname}`)
      if (url.pathname === SMOKE_HEALTH_PATH) {
        return Response.json({ ok: true }, { status: 200 })
      }
      if ((SMOKE_ROUTE_PATHS as ReadonlyArray<string>).includes(url.pathname)) {
        return new Response('<html></html>', { status: 200, headers: { [CACHE_STATUS_HEADER]: 'miss' } })
      }
      if (url.pathname === SMOKE_CACHE_PATH) {
        cacheRequests += 1
        return new Response('<html></html>', {
          status: 200,
          headers: { [CACHE_STATUS_HEADER]: cacheRequests === 1 ? 'miss' : 'hit' },
        })
      }
      return new Response('not found', { status: 404 })
    },
    now: () => {
      clock += 100
      return clock
    },
    sleep: async (ms) => {
      calls.push(`sleep:${ms}`)
    },
    ...overrides,
  }
}

const defaultOptions = (overrides: Partial<DeployGateOptions> = {}): DeployGateOptions => ({
  mode: 'alchemy',
  gates: { allowDirty: false, allowBranch: false },
  siteUrl: 'https://staging.viz-cad.com',
  alchemyFlags: ['--yes'],
  ...overrides,
})

describe('runDeployGates', () => {
  it('runs every alchemy gate in strict order on the happy path', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(defaultOptions(), makeHappyDeps(calls))

    expect(report.ok).toBe(true)
    expect(report.steps.map((s) => [s.name, s.status])).toEqual([
      ['git', 'pass'],
      ['check', 'pass'],
      ['migrations', 'pass'],
      ['build', 'pass'],
      ['target', 'pass'],
      ['deploy', 'pass'],
      ['smoke:health', 'pass'],
      ['smoke:routes', 'pass'],
      ['smoke:cache', 'pass'],
    ])
    expect(calls).toEqual([
      'git:status',
      'git:branch',
      'check',
      'migrations',
      'build',
      'target',
      'deploy',
      `fetch:${SMOKE_HEALTH_PATH}`,
      ...SMOKE_ROUTE_PATHS.map((p) => `fetch:${p}`),
      `fetch:${SMOKE_CACHE_PATH}`,
      `sleep:${CACHE_SETTLE_MS}`,
      `fetch:${SMOKE_CACHE_PATH}`,
    ])
    expect(report.steps.find((s) => s.name === 'smoke:cache')?.detail).toContain('miss -> hit')
    expect(report.steps.find((s) => s.name === 'deploy')?.detail).toContain('--yes')
  })

  it('omits the alchemy target gate in wrangler deploy mode', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(defaultOptions({ mode: 'deploy', alchemyFlags: [] }), makeHappyDeps(calls))
    expect(report.ok).toBe(true)
    expect(report.steps.map((s) => s.name)).not.toContain('target')
    expect(calls).not.toContain('target')
  })

  it('stops before check when working tree is dirty, unless --allow-dirty is set', async () => {
    const calls: Array<string> = []
    const dirtyDeps = makeHappyDeps(calls, {
      gitStatus: () => {
        calls.push('git:status')
        return { ok: true, stdout: ' M scripts/staging.ts\n?? temp.txt\n' }
      },
    })
    const blocked = await runDeployGates(defaultOptions(), dirtyDeps)
    expect(blocked.ok).toBe(false)
    expect(calls).toEqual(['git:status'])
    expect(blocked.steps[0]).toMatchObject({ name: 'git', status: 'fail', detail: expect.stringContaining('--allow-dirty') })
    expect(blocked.steps.slice(1).every((s) => s.status === 'skip')).toBe(true)

    const allowedCalls: Array<string> = []
    const allowed = await runDeployGates(
      defaultOptions({ gates: { allowDirty: true, allowBranch: false } }),
      makeHappyDeps(allowedCalls, {
        gitStatus: () => {
          allowedCalls.push('git:status')
          return { ok: true, stdout: ' M scripts/staging.ts\n' }
        },
      }),
    )
    expect(allowed.ok).toBe(true)
    expect(allowed.steps[0]?.detail).toContain('--allow-dirty')
  })

  it('stops before check when branch is not rewrite, unless --allow-branch is set', async () => {
    const calls: Array<string> = []
    const blocked = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        gitBranch: () => {
          calls.push('git:branch')
          return { ok: true, stdout: 'rewrite-feature\n' }
        },
      }),
    )
    expect(blocked.ok).toBe(false)
    expect(calls).toEqual(['git:status', 'git:branch'])
    expect(blocked.steps[0]).toMatchObject({ name: 'git', status: 'fail', detail: expect.stringContaining('--allow-branch') })

    const allowedCalls: Array<string> = []
    const allowed = await runDeployGates(
      defaultOptions({ gates: { allowDirty: false, allowBranch: true } }),
      makeHappyDeps(allowedCalls, {
        gitBranch: () => {
          allowedCalls.push('git:branch')
          return { ok: true, stdout: 'rewrite-feature\n' }
        },
      }),
    )
    expect(allowed.ok).toBe(true)
    expect(allowed.steps[0]?.detail).toContain('--allow-branch')
  })

  it('stops before migrations when pnpm check fails', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        runCheck: () => {
          calls.push('check')
          return { ok: false }
        },
      }),
    )
    expect(report.ok).toBe(false)
    expect(calls).toEqual(['git:status', 'git:branch', 'check'])
    expect(report.steps.find((s) => s.name === 'migrations')?.status).toBe('skip')
  })

  it('stops before build and lists pending D1 migrations', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        listMigrations: () => {
          calls.push('migrations')
          return { ok: true, stdout: 'Migrations to be applied:\n│ 0019_pending.sql │\n│ 0020_more.sql │\n' }
        },
      }),
    )
    expect(report.ok).toBe(false)
    expect(calls).toEqual(['git:status', 'git:branch', 'check', 'migrations'])
    const step = report.steps.find((s) => s.name === 'migrations')
    expect(step?.status).toBe('fail')
    expect(step?.detail).toContain('0019_pending.sql')
    expect(step?.detail).toContain('0020_more.sql')
    expect(step?.detail).toContain('pnpm db:migrate:staging')
    expect(report.steps.find((s) => s.name === 'build')?.status).toBe('skip')
  })

  it('stops before deploy when build fails', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        runBuild: () => {
          calls.push('build')
          return { ok: false, detail: 'marketing JS over ceiling' }
        },
      }),
    )
    expect(report.ok).toBe(false)
    expect(calls).toEqual(['git:status', 'git:branch', 'check', 'migrations', 'build'])
    expect(report.steps.find((s) => s.name === 'deploy')?.status).toBe('skip')
  })

  it('stops before smoke checks when deploy fails', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        runDeploy: () => {
          calls.push('deploy')
          return { ok: false }
        },
      }),
    )
    expect(report.ok).toBe(false)
    expect(calls).toEqual(['git:status', 'git:branch', 'check', 'migrations', 'build', 'target', 'deploy'])
    expect(report.steps.find((s) => s.name === 'smoke:health')?.status).toBe('skip')
  })

  it('fails smoke:health when /api/health returns {"ok":false} or non-200', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        fetch: async () => Response.json({ ok: false }, { status: 200 }),
      }),
    )
    expect(report.ok).toBe(false)
    expect(report.steps.find((s) => s.name === 'smoke:health')?.status).toBe('fail')
    expect(report.steps.find((s) => s.name === 'smoke:routes')?.status).toBe('skip')
  })

  it('fails smoke:routes when any checked route does not return 200', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        fetch: async (input) => {
          const path = new URL(String(input)).pathname
          if (path === SMOKE_HEALTH_PATH) return Response.json({ ok: true }, { status: 200 })
          if (path === '/pricing') return new Response(null, { status: 302 })
          return new Response('ok', { status: 200 })
        },
      }),
    )
    expect(report.ok).toBe(false)
    expect(report.steps.find((s) => s.name === 'smoke:routes')).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('/pricing returned HTTP 302'),
    })
    expect(report.steps.find((s) => s.name === 'smoke:cache')?.status).toBe('skip')
  })

  it('fails smoke:cache when the second request is not a hit', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        fetch: async (input) => {
          const path = new URL(String(input)).pathname
          if (path === SMOKE_HEALTH_PATH) return Response.json({ ok: true }, { status: 200 })
          return new Response('<html></html>', { status: 200, headers: { [CACHE_STATUS_HEADER]: 'miss' } })
        },
      }),
    )
    expect(report.ok).toBe(false)
    expect(report.steps.find((s) => s.name === 'smoke:cache')).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('expected "hit"'),
    })
  })

  it('passes smoke:cache on an already-warmed hit -> hit without sleeping', async () => {
    const calls: Array<string> = []
    const report = await runDeployGates(
      defaultOptions(),
      makeHappyDeps(calls, {
        fetch: async (input) => {
          const path = new URL(String(input)).pathname
          if (path === SMOKE_HEALTH_PATH) return Response.json({ ok: true }, { status: 200 })
          return new Response('<html></html>', { status: 200, headers: { [CACHE_STATUS_HEADER]: 'hit' } })
        },
      }),
    )
    expect(report.ok).toBe(true)
    expect(calls.some((c) => c.startsWith('sleep:'))).toBe(false)
    expect(report.steps.find((s) => s.name === 'smoke:cache')?.detail).toContain('hit -> hit')
  })
})

describe('formatSummaryTable', () => {
  it('renders a readable summary table with status and details', async () => {
    const report = await runDeployGates(defaultOptions(), makeHappyDeps([]))
    const table = formatSummaryTable(report)
    expect(table).toContain('Staging deploy summary (alchemy -> https://staging.viz-cad.com)')
    expect(table).toContain('Gate')
    expect(table).toContain('smoke:cache')
    expect(table).toContain('PASS')
  })
})
