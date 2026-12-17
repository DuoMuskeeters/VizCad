import { describe, expect, it } from 'vitest'
import { roleHintKey, roleKey } from '#/app/roles'
import { ACCESS_LEVELS, GUEST_LEVELS, INVITABLE_ROLES, isOneOf, LINK_LEVELS, unreachable, WORKSPACE_ROLES } from './domain'

describe('domain value lists (A-F4, A-F5)', () => {
  it('isOneOf narrows only the listed values', () => {
    const isRole = isOneOf(WORKSPACE_ROLES)
    expect(WORKSPACE_ROLES.every(isRole)).toBe(true)
    for (const value of ['', 'Owner', 'admin,owner', 'constructor', 'toString', null, undefined, 1, {}]) expect(isRole(value)).toBe(false)
  })

  it('keeps the lists nested the way the permission rules assume', () => {
    expect(ACCESS_LEVELS).toEqual(['view', 'comment', 'download', 'edit'])
    expect(GUEST_LEVELS.every(isOneOf(ACCESS_LEVELS))).toBe(true)
    expect(LINK_LEVELS.every(isOneOf(GUEST_LEVELS))).toBe(true)
    expect(INVITABLE_ROLES.every(isOneOf(WORKSPACE_ROLES))).toBe(true)
    expect(INVITABLE_ROLES).not.toContain('owner')
    expect(INVITABLE_ROLES).not.toContain('guest')
  })

  it('every role has its own label and every invitable role its own hint', () => {
    expect(new Set(WORKSPACE_ROLES.map(roleKey)).size).toBe(WORKSPACE_ROLES.length)
    expect(new Set(INVITABLE_ROLES.map(roleHintKey)).size).toBe(INVITABLE_ROLES.length)
    const rejected = () => {
      // @ts-expect-error: owner is not an invitable role
      void roleHintKey('owner')
      // @ts-expect-error: guest is not an invitable role
      void roleHintKey('guest')
    }
    expect(typeof rejected).toBe('function')
  })

  it('an exhaustive switch falls back for a value outside its union', () => {
    // `as never` stands for a stored value that slipped past its CHECK: the fallback (fail closed) is returned.
    expect(unreachable('download,edit' as never, 0)).toBe(0)
  })
})
