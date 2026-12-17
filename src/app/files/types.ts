/** Browser-side shapes of the file API answers (src/shared/fileViews.ts has the file views themselves; programs stay server-only). */
import type { AnyFileView, FileView, GuestFileView } from '#/shared/fileViews'
import type { AppInput, AppOutput } from '../api'

export type { AnyFileView, FileView, GuestFileView }

export type FileFilter = 'all' | 'recent' | 'starred' | 'mine'
export type FileSort = 'updated' | 'created' | 'name' | 'size'

export type LinkLevel = ShareLinkSummary['level']
/** Wire shapes, straight from the operations' results (src/server/http/app.ts `AppApi`). */
export type ShareLinkSummary = AppOutput<'getShareSettings'>['links'][number]
export type UploadTicket = AppOutput<'requestUpload'>
export type UploadedFile = AppOutput<'completeUpload'>

export type MoveEffects = NonNullable<AppInput<'moveFile'>['expected']>

/** A full internal view carries `can.edit`; a guest's view only `download` and `comment`. */
export const isFullView = (file: AnyFileView): file is FileView => 'projectId' in file

export type FileAbilities = {
  readonly edit: boolean
  readonly download: boolean
  readonly comment: boolean
  readonly share: boolean
  readonly trash: boolean
  readonly viewHistory: boolean
}

export const abilitiesOf = (file: AnyFileView): FileAbilities =>
  isFullView(file)
    ? file.can
    : { edit: false, download: file.can.download, comment: file.can.comment, share: false, trash: false, viewHistory: false }

export const contentUrl = (fileId: string, version?: string) =>
  `/api/files/${encodeURIComponent(fileId)}/content${version === undefined ? '' : `?v=${encodeURIComponent(version)}`}`

/** What the 3D viewer reads (docs/11 §2.4): the current version, audited as a preview, not a download. */
export const modelUrl = (fileId: string) => `/api/files/${encodeURIComponent(fileId)}/model`

export const thumbnailUrl = (fileId: string, version: number) => `/api/files/${encodeURIComponent(fileId)}/thumbnail?v=${version}`
