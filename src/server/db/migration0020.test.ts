import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { checkMigration } from '../../../scripts/check-migrations'
import { applyMigrations, openMemoryD1 } from '../testing/memoryD1'

const sql0020 = readFileSync(new URL('../../../drizzle/0020_r2key_indexes.sql', import.meta.url), 'utf8')

describe('0020_r2key_indexes', () => {
  it('only creates indexes (partial where the column is nullable) and passes the allowlist', () => {
    expect(checkMigration('0020_r2key_indexes.sql', sql0020)).toEqual([])
    const statements = sql0020.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)
    for (const statement of statements) expect(statement).toMatch(/^CREATE INDEX `\w+` ON `(files|file_versions|share_links)` /)
    for (const statement of statements.filter((s) => /\(`(thumbnailR2Key|derivativeR2Key)`\)/.test(s))) expect(statement).toMatch(/WHERE "\w+"\."\w+" IS NOT NULL;?$/)
  })

  it('applies on a database that already holds rows (legacy keys, NULL thumbnails)', () => {
    const d1 = openMemoryD1({ migrate: false })
    applyMigrations(d1.sqlite, { to: 20 })
    d1.sqlite.exec(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u', 'U', 'u@x.test', 1, 1, 1)`)
    d1.sqlite.exec(`INSERT INTO files (id, name, r2Key, size, mimeType, extension, status, userId, createdAt, updatedAt) VALUES ('f', 'a.step', 'u/f/a.step', 1, 'model/step', 'step', 'uploaded', 'u', 1, 1)`)
    applyMigrations(d1.sqlite, { from: 20 })
    const names = (d1.sqlite.prepare(`SELECT name FROM sqlite_schema WHERE type = 'index' AND name LIKE '%r2key_idx' OR name = 'share_links_file_idx'`).all() as Array<{ name: string }>).map((r) => r.name).sort()
    expect(names).toEqual(['file_versions_derivative_r2key_idx', 'file_versions_r2key_idx', 'file_versions_thumbnail_r2key_idx', 'files_derivative_r2key_idx', 'files_thumbnail_r2key_idx', 'share_links_file_idx'])
    d1.close()
  })
})
