/**
 * The phone rule of docs/11 §2.5: no STEP/IGES conversion and no STEP/IGES/3MF thumbnail on phones (memory, battery).
 * Detection: `navigator.deviceMemory < 4`, or a coarse pointer on a narrow screen. A wrong guess only delays a result.
 */
import { isConvertFormat, MAX_CONVERT_BYTES, type SourceFormat } from './worker/protocol'

export type DeviceHints = {
  readonly deviceMemory?: number | undefined
  readonly coarsePointer: boolean
  readonly shortSide: number
  /** `navigator.maxTouchPoints`: above 1 on iPads (which report a Mac user agent) and touch laptops. */
  readonly touchPoints?: number | undefined
  /** `navigator.platform`: `MacIntel` on Macs and on iPads, which present themselves as one. */
  readonly platform?: string | undefined
}

export const readDeviceHints = (): DeviceHints => ({
  deviceMemory: 'deviceMemory' in navigator && typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : undefined,
  coarsePointer: typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
  shortSide: Math.min(window.screen.width, window.screen.height),
  touchPoints: navigator.maxTouchPoints,
  platform: navigator.platform,
})

export const isPhone = (hints: DeviceHints) => (hints.deviceMemory !== undefined && hints.deviceMemory < 4) || (hints.coarsePointer && hints.shortSide < 600)

/**
 * Whether STEP/IGES conversion waits for a tap and STEP/IGES/3MF thumbnails and derivatives are skipped (V-F8). A phone,
 * or iPadOS: a Mac platform with touch (no Mac has a touch screen) and no `deviceMemory`, a short side of 744 px or more
 * and tab limits below the 1.7 GB the OCCT WASM may need. Firefox has no `deviceMemory` on any system, so a Windows or
 * Linux touch laptop is not caught by it. `isPhone` stays the layout rule.
 */
const isIpadOs = (hints: DeviceHints) => hints.deviceMemory === undefined && (hints.touchPoints ?? 0) > 1 && hints.platform?.startsWith('Mac') === true

export const limitsConversion = (hints: DeviceHints) => isPhone(hints) || isIpadOs(hints)

/** Opening STEP/IGES runs the 7 MB OCCT WASM and can need gigabytes: on a phone the person starts it. */
export const deferOpen = (format: SourceFormat, phone: boolean) => phone && (format === 'step' || format === 'iges')

/**
 * Whether this device should render a thumbnail for the file (upload and lazy-on-open paths). `maxConvertBytes` is the
 * workspace's conversion limit (file view or upload answer); STL/OBJ/PLY may be twice as large (no WASM heap involved).
 */
export const canMakeThumbnail = (format: SourceFormat, size: number, phone: boolean, maxConvertBytes: number = MAX_CONVERT_BYTES) => {
  if (isConvertFormat(format)) return !phone && size <= maxConvertBytes
  return size <= 2 * maxConvertBytes
}
