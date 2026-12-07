import { describe, expect, it } from 'vitest'
import { canMakeThumbnail, deferOpen, isPhone, limitsConversion } from './device'
import { MAX_CONVERT_BYTES } from './worker/protocol'

describe('phone rule (docs/11 §2.5)', () => {
  it('detects phones by memory or by coarse pointer on a narrow screen', () => {
    expect(isPhone({ deviceMemory: 2, coarsePointer: false, shortSide: 1080 })).toBe(true)
    expect(isPhone({ deviceMemory: 8, coarsePointer: true, shortSide: 390 })).toBe(true)
    expect(isPhone({ deviceMemory: 8, coarsePointer: true, shortSide: 820 })).toBe(false)
    expect(isPhone({ coarsePointer: false, shortSide: 390 })).toBe(false)
  })

  it('limits conversion on phones and on iPadOS (a Mac platform with touch, no deviceMemory, V-F8), not on desktops', () => {
    // iPad Pro in Safari: no deviceMemory, fine-or-coarse pointer, 1024 px short side, a Mac platform, 5 touch points.
    expect(limitsConversion({ coarsePointer: true, shortSide: 1024, touchPoints: 5, platform: 'MacIntel' })).toBe(true)
    expect(limitsConversion({ coarsePointer: false, shortSide: 834, touchPoints: 5, platform: 'MacIntel' })).toBe(true)
    expect(isPhone({ coarsePointer: true, shortSide: 1024, touchPoints: 5, platform: 'MacIntel' })).toBe(false)
    // Phones stay limited; a Mac in Safari (no touch) and a Chrome touch laptop that reports 8 GB are not.
    expect(limitsConversion({ deviceMemory: 8, coarsePointer: true, shortSide: 390, touchPoints: 5 })).toBe(true)
    expect(limitsConversion({ coarsePointer: false, shortSide: 900, touchPoints: 0, platform: 'MacIntel' })).toBe(false)
    expect(limitsConversion({ deviceMemory: 8, coarsePointer: false, shortSide: 900, touchPoints: 10, platform: 'Win32' })).toBe(false)
    // Firefox has no deviceMemory anywhere: a Windows or Linux touch laptop is not an iPad.
    expect(limitsConversion({ coarsePointer: false, shortSide: 1080, touchPoints: 10, platform: 'Win32' })).toBe(false)
    expect(limitsConversion({ coarsePointer: true, shortSide: 1200, touchPoints: 10, platform: 'Linux x86_64' })).toBe(false)
    expect(limitsConversion({ coarsePointer: false, shortSide: 1080, touchPoints: 10 })).toBe(false)
  })

  it('defers only STEP/IGES opening on phones', () => {
    expect(deferOpen('step', true)).toBe(true)
    expect(deferOpen('iges', true)).toBe(true)
    expect(deferOpen('3mf', true)).toBe(false)
    expect(deferOpen('stl', true)).toBe(false)
    expect(deferOpen('step', false)).toBe(false)
  })

  it('skips STEP/IGES/3MF thumbnails on phones and above the convert limit', () => {
    expect(canMakeThumbnail('stl', 1000, true)).toBe(true)
    expect(canMakeThumbnail('step', 1000, true)).toBe(false)
    expect(canMakeThumbnail('3mf', 1000, true)).toBe(false)
    expect(canMakeThumbnail('step', 1000, false)).toBe(true)
    expect(canMakeThumbnail('step', MAX_CONVERT_BYTES + 1, false)).toBe(false)
  })
})
