import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Auth } from '../services/Auth'

/**
 * Review 2026-12-07 S-F10: `Auth.setActiveWorkspace` trusts its caller to have checked access. The id it takes is a
 * capability only `canSelect` (workspaces.ts) creates, so skipping the check is a type error, and no other server file
 * may create one by a cast.
 */
type SetActive = Auth['Service']['setActiveWorkspace']

describe('SelectableWorkspaceId', () => {
  it('a raw string is not accepted where a selectable id is', () => {
    const takes = (_: Parameters<SetActive>[1]) => undefined
    // @ts-expect-error a plain workspace id has not been checked
    takes('acme')
    takes(null)
    expect(true).toBe(true)
  })

  it('only workspaces.ts creates one (tests may, to drive the service directly)', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const files = (dir: string): Array<string> =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
      })
    const minting = files(root).filter((path) => /as SelectableWorkspaceId\b/.test(readFileSync(path, 'utf8'))).map((path) => relative(root, path))
    expect(minting).toEqual(['programs/workspaces.ts'])
  })
})
