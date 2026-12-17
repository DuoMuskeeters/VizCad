/* eslint-disable no-console -- the subject is console output */
import { Effect } from 'effect'
import { describe, it } from 'vitest'
import { allowErrorLogs, allowErrorLogsMatching } from './logs'

// Without an opt-in each of these tests would fail in the guard's afterEach (checked by hand when it was written).
allowErrorLogsMatching(/^known fixed line$/)

describe('error log guard', () => {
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
