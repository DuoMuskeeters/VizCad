import { unstable_readConfig } from 'wrangler'
import { describe, expect, it } from 'vitest'
import { DAILY, HOURLY, PURGE } from '../src/server/programs/cron'

describe('wrangler cron triggers', () => {
  it('staging (top level) has the cron list, production has none', () => {
    const staging = unstable_readConfig({ config: 'wrangler.jsonc' })
    const production = unstable_readConfig({ config: 'wrangler.jsonc', env: 'production' })
    expect(staging.triggers.crons).toEqual([HOURLY, DAILY, PURGE])
    expect(production.triggers.crons).toEqual([])
  })
  it('stays within the Free plan account limit of 5 cron triggers across every env (review 2026-12-07 V-F2)', () => {
    // The limit is per account, so the legacy `vizcad` Worker's triggers count too: the cutover must merge, not add.
    const all = [undefined, 'production'].flatMap((env) => unstable_readConfig({ config: 'wrangler.jsonc', ...(env === undefined ? {} : { env }) }).triggers.crons)
    expect(all.length).toBeLessThanOrEqual(5)
  })
})
