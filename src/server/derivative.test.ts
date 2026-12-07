import { describe, expect, it } from 'vitest'
import { failedMetaText, modelPreview, type DerivativeColumns } from './derivative'

const step = (state: string | null, meta: string | null): DerivativeColumns => ({ extension: 'step', derivativeR2Key: null, derivativeState: state, derivativeMeta: meta, size: 1000 })

describe('modelPreview', () => {
  it('a stored failure about the file stays failed', () => {
    expect(modelPreview(step('failed', failedMetaText('corrupt')), true, 5000).derivative).toEqual({ state: 'failed', code: 'corrupt', parts: null })
  })

  it('a stored device failure (timeout, out_of_memory) reads as no record, so the next device converts (V-F9)', () => {
    for (const code of ['timeout', 'out_of_memory'] as const) {
      const preview = modelPreview(step('failed', failedMetaText(code)), true, 5000)
      expect(preview.derivative, code).toBeNull()
      expect(preview.kind).toBe('source')
    }
  })
})
