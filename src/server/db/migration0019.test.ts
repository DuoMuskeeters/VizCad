import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { checkMigration } from '../../../scripts/check-migrations'
import { applyMigrations, openMemoryD1, type MemoryD1 } from '../testing/memoryD1'

const sql0019 = readFileSync(new URL('../../../drizzle/0019_cache_purge_log.sql', import.meta.url), 'utf8')

describe('0019_cache_purge_log', () => {
  let d1: MemoryD1

  beforeEach(() => {
    d1 = openMemoryD1({ migrate: false })
    applyMigrations(d1.sqlite, { to: 19 - 1 })
    // A row queued by the code before 0019 (no logId column yet).
    d1.sqlite.exec(`INSERT INTO cache_purges (kind, target, reason, createdAt, notBefore) VALUES ('url', 'https://vizcad.test/blog', 'publish', 1, 1)`)
  })
  afterEach(() => d1.close())

  it('only adds a table, a nullable column and an index on rewrite-only tables; it passes the allowlist', () => {
    expect(checkMigration('0019_cache_purge_log.sql', sql0019)).toEqual([])
    expect(sql0019).not.toMatch(/\bDROP\b|\bRENAME\b|__new_|^\s*(UPDATE|DELETE|INSERT)\b/im)
    expect(sql0019.match(/ALTER TABLE `(\w+)`/g)).toEqual(['ALTER TABLE `cache_purges`'])
  })

  it('keeps queued rows (logId NULL), and the old insert shape still works; log counts and lengths are bounded', () => {
    applyMigrations(d1.sqlite, { from: 19 - 1 })
    expect(d1.sqlite.prepare(`SELECT target, logId FROM cache_purges`).get()).toEqual({ target: 'https://vizcad.test/blog', logId: null })
    // Code from before this PR (still running during a deploy) names only the old columns.
    d1.sqlite.exec(`INSERT INTO cache_purges (kind, target, reason, createdAt, notBefore) VALUES ('url', 'https://vizcad.test/', 'publish', 1, 2) ON CONFLICT DO NOTHING`)
    const log = (values: string) => d1.sqlite.exec(`INSERT INTO cache_purge_log (reason, subject, sample, targets, host, createdAt, purged, dropped) VALUES (${values})`)
    log(`'publish', 'Hello', 'https://vizcad.test/blog/hello', 3, 0, 1, 0, 0`)
    expect(d1.sqlite.prepare(`SELECT purged, dropped, lastError FROM cache_purge_log`).get()).toEqual({ purged: 0, dropped: 0, lastError: null })
    expect(() => log(`'publish', NULL, 'x', -1, 0, 1, 0, 0`)).toThrow(/CHECK/)
    expect(() => log(`'publish', '${'x'.repeat(201)}', 'x', 1, 0, 1, 0, 0`)).toThrow(/CHECK/)
    expect(() => log(`'${'r'.repeat(41)}', NULL, 'x', 1, 0, 1, 0, 0`)).toThrow(/CHECK/)
  })
})
