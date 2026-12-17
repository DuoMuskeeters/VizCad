/** Browser client for `POST /api/cms/<operation>` (src/server/http/cms.ts). No `effect` here: this code ships to the client. */
import type { CmsApi, CmsUploadOutput, CmsVariantOutput } from '#/server/http/cms'

/** Operation names, request bodies and results come from the server's table (`import type`: erased from the bundle). */
export type CmsOperation = keyof CmsApi
export type CmsInput<K extends CmsOperation> = CmsApi[K]['input']
export type CmsOutput<K extends CmsOperation> = CmsApi[K]['output']

export type CmsFailure = {
  readonly ok: false
  /** 0 = the request never reached the server. */
  readonly status: number
  /** Tagged error name (`ContentConflict`, `PublishBlocked` …), or `Network` / `Unknown`. */
  readonly error: string
  /** `PublishBlocked`: the fixed reason code. */
  readonly reason?: string
  /** `PublishBlocked` `invalid-fields` / `other-locales-live`: the field names or locales. */
  readonly fields?: ReadonlyArray<string>
  /** `TextTooLong`: the field and its limit. */
  readonly field?: string
  readonly max?: number
}

export type CmsResult<T> = { readonly ok: true; readonly data: T } | CmsFailure

export type CmsCall = <K extends CmsOperation>(operation: K, body: CmsInput<K>) => Promise<CmsResult<CmsOutput<K>>>

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const readJson = async (response: Response): Promise<Record<string, unknown>> => {
  try {
    const body: unknown = await response.json()
    return isRecord(body) ? body : {}
  } catch {
    return {}
  }
}

const strings = (value: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value) : undefined

const send = async <T>(fetcher: typeof fetch, operation: string, init: { readonly contentType: string; readonly body: BodyInit }): Promise<CmsResult<T>> => {
    try {
      const response = await fetcher(`/api/cms/${operation}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': init.contentType },
        body: init.body,
      })
      const json = await readJson(response)
      if (response.ok && json['ok'] === true) return { ok: true, data: json['data'] as T }
      const fields = strings(json['fields'])
      return {
        ok: false,
        status: response.status,
        error: typeof json['error'] === 'string' ? json['error'] : 'Unknown',
        ...(typeof json['reason'] === 'string' ? { reason: json['reason'] } : {}),
        ...(fields === undefined ? {} : { fields }),
        ...(typeof json['field'] === 'string' ? { field: json['field'] } : {}),
        ...(typeof json['max'] === 'number' ? { max: json['max'] } : {}),
      }
    } catch {
      return { ok: false, status: 0, error: 'Network' }
    }
  }

export const makeCmsCall =
  (fetcher: typeof fetch = (...args) => fetch(...args)): CmsCall =>
  <K extends CmsOperation>(operation: K, body: CmsInput<K>) =>
    send<CmsOutput<K>>(fetcher, operation, { contentType: 'application/json', body: JSON.stringify(body) })

/**
 * `POST /api/cms/assets` with the image bytes (its type as Content-Type; the server judges the magic bytes). With
 * `variantOf`, the bytes are that image's 800 px copy (`?variant=800&of={id}`).
 */
export type CmsUpload = {
  (image: Blob): Promise<CmsResult<CmsUploadOutput>>
  (image: Blob, variantOf: string): Promise<CmsResult<CmsVariantOutput>>
  (image: Blob, variantOf?: string): Promise<CmsResult<CmsUploadOutput | CmsVariantOutput>>
}

export const makeCmsUpload =
  (fetcher: typeof fetch = (...args) => fetch(...args)): CmsUpload =>
  (image: Blob, variantOf?: string) =>
    send<CmsUploadOutput & CmsVariantOutput>(fetcher, variantOf === undefined ? 'assets' : `assets?variant=800&of=${encodeURIComponent(variantOf)}`, {
      contentType: image.type || 'application/octet-stream',
      body: image,
    })

const FIXTURE_KEY = 'vizcad_admin_fixture'

/**
 * Dev only: `?fixture=admin` (and the other `AdminScenario`s) swaps the network for an in-memory API (admin/fixture.ts),
 * kept for the tab in sessionStorage so in-app navigation keeps it. The branch is dropped from production builds.
 */
const devFetcher = (): Promise<typeof fetch> | null => {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null
  const fromUrl = new URLSearchParams(window.location.search).get('fixture')
  let scenario: string | null = null
  try {
    if (fromUrl?.startsWith('admin')) sessionStorage.setItem(FIXTURE_KEY, fromUrl)
    scenario = sessionStorage.getItem(FIXTURE_KEY)
  } catch {
    scenario = fromUrl
  }
  if (scenario === null) return null
  return import('./fixture').then((m) => m.fixtureCmsFetch(m.isAdminScenario(scenario) ? scenario : 'admin'))
}

let fixture: Promise<typeof fetch> | null | undefined
const live = makeCmsCall()

/** Image upload through the same network or fixture as `cmsCall`. */
export const cmsUpload: CmsUpload = async (image: Blob, variantOf?: string) => {
  if (fixture === undefined) fixture = devFetcher()
  return makeCmsUpload(fixture === null ? undefined : await fixture)(image, variantOf)
}

/** The admin screens' client: the network, or in development the `?fixture=` stand-in. */
export const cmsCall: CmsCall = async (operation, body) => {
  if (fixture === undefined) fixture = devFetcher()
  if (fixture === null) return live(operation, body)
  return makeCmsCall(await fixture)(operation, body)
}
