/* eslint-disable no-console -- this module wraps console to catch error logs */
/**
 * Unexpected error logs fail the test that wrote them (docs/reviews/2026-12-07 Dalga B): a `console.error` call, or an
 * Effect log line at ERROR/FATAL level (the default logger writes `[time] ERROR (#n): …` with console.log or
 * console.error). A test that expects one calls `allowErrorLogs()` first; a file whose subject logs a known fixed line
 * calls `allowErrorLogsMatching(pattern)` at the top level. Installed by vitest.config.ts `setupFiles`.
 */
import { afterEach, beforeEach } from 'vitest'

const EFFECT_ERROR = /^\[[^\]]*\] (ERROR|FATAL) \(#/

let allowed = false
let seen: Array<string> = []
const patterns: Array<RegExp> = []

/** The current test expects error logs (they are still printed). */
export const allowErrorLogs = () => {
  allowed = true
}

/** Every test of this file may log lines matching `pattern` (call it at the top level of the test file). */
export const allowErrorLogsMatching = (pattern: RegExp) => {
  patterns.push(pattern)
}

const text = (args: ReadonlyArray<unknown>) => args.map((arg) => (arg instanceof Error ? (arg.stack ?? arg.message) : String(arg))).join(' ')

export const installErrorLogGuard = () => {
  const original = { error: console.error, log: console.log }
  console.error = (...args: Array<unknown>) => {
    seen.push(text(args))
    original.error(...args)
  }
  console.log = (...args: Array<unknown>) => {
    if (typeof args[0] === 'string' && EFFECT_ERROR.test(args[0])) seen.push(text(args))
    original.log(...args)
  }
  beforeEach(() => {
    allowed = false
    seen = []
  })
  afterEach(() => {
    const lines = seen.filter((line) => !patterns.some((pattern) => pattern.test(line)))
    seen = []
    if (allowed || lines.length === 0) return
    throw new Error(`Unexpected error log (call allowErrorLogs() in a test that expects one):\n${lines.map((line) => line.slice(0, 500)).join('\n')}`)
  })
}
