import { lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every agent reads the same rules: CLAUDE.md, with AGENTS.md (Codex, Cursor, …) and GEMINI.md (Gemini, Antigravity)
 * as symlinks to it. Agents that do not load `.claude/skills` by themselves find the skills through the index in
 * CLAUDE.md, so the index has to match the folder.
 */
const root = join(import.meta.dirname, '..')
const rules = readFileSync(join(root, 'CLAUDE.md'), 'utf8')
const skillsDir = join(root, '.claude/skills')

const skillFolders = () => readdirSync(skillsDir).filter((name) => statSync(join(skillsDir, name)).isDirectory()).sort()

describe('agent rules', () => {
  it.each(['AGENTS.md', 'GEMINI.md'])('%s is a symlink to CLAUDE.md', (file) => {
    expect(lstatSync(join(root, file)).isSymbolicLink(), `${file} must be a symlink, not a copy that drifts`).toBe(true)
    expect(readlinkSync(join(root, file))).toBe('CLAUDE.md')
  })

  it('the skill index in CLAUDE.md lists exactly the folders in .claude/skills', () => {
    const block = /<!-- skills:start -->([\s\S]*?)<!-- skills:end -->/.exec(rules)?.[1] ?? ''
    const indexed = block.split(',').map((name) => name.trim()).filter(Boolean).sort()
    expect(indexed).toEqual(skillFolders())
  })

  it('every skill folder has a SKILL.md', () => {
    expect(skillFolders().filter((name) => !readdirSync(join(skillsDir, name)).includes('SKILL.md'))).toEqual([])
  })

  it('every skill the task table recommends exists', () => {
    const section = rules.slice(rules.indexOf('## Skills'), rules.indexOf('<!-- skills:start -->'))
    const tableRows = section.split('\n').filter((line) => line.startsWith('|') || line.startsWith('Always:'))
    const named = tableRows.flatMap((line) => [...line.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1] ?? ''))
    const folders = new Set(skillFolders())
    expect(named.length).toBeGreaterThan(20)
    expect(named.filter((name) => !folders.has(name))).toEqual([])
  })
})
