/* eslint-disable no-console -- this module wraps console to catch error logs */
/**
 * Unexpected error logs fail the test that wrote them (docs/reviews/2026-12-07 Dalga B): a `console.error` call, or an
 * Effect log line at ERROR/FATAL level (the default logger writes `[time] ERROR (#n): …` with console.log or
 * console.error). A test that expects one calls `allowErrorLogs()` first; a file whose subject logs a known fixed line
 * calls `allowErrorLogsMatching(pattern)` at the top level. Installed by vitest.config.ts `setupFiles`.
 */
import { afterEach, beforeEach } from 'vitest'

const EFFECT_ERROR = /^\[[^\]]*\] (ERROR|FATAL) \(#/

export type ConsoleSink = {
  error: (...args: Array<unknown>) => void
  log: (...args: Array<unknown>) => void
}

export type ErrorLogGuard = {
  readonly allowErrorLogs: () => void
  readonly allowErrorLogsMatching: (pattern: RegExp) => void
  readonly beginTest: () => void
  readonly endTest: () => void
  readonly uninstall: () => void
}

const text = (args: ReadonlyArray<unknown>) => args.map((arg) => (arg instanceof Error ? (arg.stack ?? arg.message) : String(arg))).join(' ')

export const createErrorLogGuard = (sink: ConsoleSink): ErrorLogGuard => {
  const original = { error: sink.error, log: sink.log }
  let allowed = false
  let seen: Array<string> = []
  const patterns: Array<RegExp> = []

  sink.error = (...args: Array<unknown>) => {
    seen.push(text(args))
    original.error.apply(sink, args)
  }
  sink.log = (...args: Array<unknown>) => {
    if (typeof args[0] === 'string' && EFFECT_ERROR.test(args[0])) seen.push(text(args))
    original.log.apply(sink, args)
  }

  return {
    allowErrorLogs: () => {
      allowed = true
    },
    allowErrorLogsMatching: (pattern: RegExp) => {
      patterns.push(pattern)
    },
    beginTest: () => {
      allowed = false
      seen = []
    },
    endTest: () => {
      const lines = seen.filter((line) => !patterns.some((pattern) => pattern.test(line)))
      seen = []
      if (allowed || lines.length === 0) return
      throw new Error(`Unexpected error log (call allowErrorLogs() in a test that expects one):\n${lines.map((line) => line.slice(0, 500)).join('\n')}`)
    },
    uninstall: () => {
      sink.error = original.error
      sink.log = original.log
    },
  }
}

let active: ErrorLogGuard | undefined

/** The current test expects error logs (they are still printed). */
export const allowErrorLogs = () => {
  active?.allowErrorLogs()
}

/** Every test of this file may log lines matching `pattern` (call it at the top level of the test file). */
export const allowErrorLogsMatching = (pattern: RegExp) => {
  active?.allowErrorLogsMatching(pattern)
}

export const installErrorLogGuard = () => {
  const guard = createErrorLogGuard(console)
  active = guard
  beforeEach(() => guard.beginTest())
  afterEach(() => guard.endTest())
  return guard
}
