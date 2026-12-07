import type { UploadFailureReason } from './upload'

/**
 * One row of the upload queue (C-H1, L4): where it goes is fixed when it is queued (workspace and target), and its phase
 * is a union, so a done row always has its file id, an error row its reason, and nothing else carries stale fields.
 */
export type UploadTarget =
  | { readonly kind: 'new'; readonly projectId: string | null }
  | { readonly kind: 'version'; readonly fileId: string }

export type UploadPhase =
  | { readonly status: 'queued' }
  | { readonly status: 'uploading'; readonly progress: number }
  | { readonly status: 'done'; readonly fileId: string }
  | { readonly status: 'error'; readonly reason: UploadFailureReason }

export type UploadItem = {
  readonly id: number
  readonly file: File
  readonly name: string
  readonly workspaceId: string
  readonly target: UploadTarget
} & UploadPhase

export const withPhase = ({ id, file, name, workspaceId, target }: UploadItem, phase: UploadPhase): UploadItem => ({ id, file, name, workspaceId, target, ...phase })

export const progressOf = (item: UploadItem): number => (item.status === 'uploading' ? item.progress : item.status === 'done' ? 1 : 0)

/** A queued or running upload of a new version of `fileId`. */
export const isPendingVersionOf = (item: UploadItem, fileId: string): boolean =>
  item.target.kind === 'version' && item.target.fileId === fileId && (item.status === 'queued' || item.status === 'uploading')
