/* eslint-disable no-console -- the subject is console output */
import { Console, Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { allowErrorLogs, allowErrorLogsMatching, createErrorLogGuard } from './logs'

const makeSink = () => {
  const errors: Array<ReadonlyArray<unknown>> = []
  const logs: Array<ReadonlyArray<unknown>> = []
  const sink: Console.Console = Object.assign(Object.create(console) as Console.Console, {
    error: (...args: Array<unknown>) => {
      errors.push(args)
    },
    log: (...args: Array<unknown>) => {
      logs.push(args)
    },
  })
  return { sink, errors, logs }
}

allowErrorLogsMatching(/^known fixed line$/)

describe('createErrorLogGuard', () => {
  it('fails on an unexpected console.error and forwards it to the sink', () => {
    const { sink, errors } = makeSink()
    const guard = createErrorLogGuard(sink)
    guard.beginTest()
    sink.error('unexpected failure')
    expect(errors).toEqual([['unexpected failure']])
    expect(() => guard.endTest()).toThrow(/Unexpected error log[\s\S]*unexpected failure/)
    guard.uninstall()
  })

  it('fails on a real Effect.logError via the default logger', async () => {
    const { sink, logs } = makeSink()
    const guard = createErrorLogGuard(sink)
    guard.beginTest()
    await Effect.runPromise(Effect.logError('real effect error').pipe(Effect.provideService(Console.Console, sink)))
    expect(logs.length).toBe(1)
    expect(() => guard.endTest()).toThrow(/Unexpected error log[\s\S]*ERROR \(#[\s\S]*real effect error/)
    guard.uninstall()
  })

  it('fails on a real Effect.logFatal via the default logger', async () => {
    const { sink, logs } = makeSink()
    const guard = createErrorLogGuard(sink)
    guard.beginTest()
    await Effect.runPromise(Effect.logFatal('real effect fatal').pipe(Effect.provideService(Console.Console, sink)))
    expect(logs.length).toBe(1)
    expect(() => guard.endTest()).toThrow(/Unexpected error log[\s\S]*FATAL \(#[\s\S]*real effect fatal/)
    guard.uninstall()
  })

  it('allows lines matching allowErrorLogsMatching and fails on non-matching lines', () => {
    const { sink } = makeSink()
    const guard = createErrorLogGuard(sink)
    guard.allowErrorLogsMatching(/^known fixed line$/)

    guard.beginTest()
    sink.error('known fixed line')
    expect(() => guard.endTest()).not.toThrow()

    guard.beginTest()
    sink.error('known fixed line')
    sink.error('unexpected other line')
    expect(() => guard.endTest()).toThrow(/Unexpected error log[\s\S]*unexpected other line/)
    guard.uninstall()
  })

  it('allows errors when allowErrorLogs() is called and resets for the next test', async () => {
    const { sink } = makeSink()
    const guard = createErrorLogGuard(sink)

    guard.beginTest()
    guard.allowErrorLogs()
    sink.error('expected error')
    await Effect.runPromise(Effect.logError('expected effect error').pipe(Effect.provideService(Console.Console, sink)))
    expect(() => guard.endTest()).not.toThrow()

    guard.beginTest()
    sink.error('leaked into next test')
    expect(() => guard.endTest()).toThrow(/Unexpected error log[\s\S]*leaked into next test/)
    guard.uninstall()
  })

  it('ignores plain console.log and real Effect.logInfo', async () => {
    const { sink, logs } = makeSink()
    const guard = createErrorLogGuard(sink)
    guard.beginTest()
    sink.log('info')
    await Effect.runPromise(Effect.logInfo('effect info').pipe(Effect.provideService(Console.Console, sink)))
    expect(logs.length).toBe(2)
    expect(() => guard.endTest()).not.toThrow()
    guard.uninstall()
  })
})

describe('installed error log guard (setupFiles)', () => {
  it('lets a test that opts in log errors, Effect logError included', async () => {
    allowErrorLogs()
    console.error('expected')
    await Effect.runPromise(Effect.logError('expected'))
  })

  it('lets every test of a file log the lines its pattern allows', () => {
    console.error('known fixed line')
  })

  it('ignores info logs', async () => {
    console.log('info')
    await Effect.runPromise(Effect.logInfo('info'))
  })
})
