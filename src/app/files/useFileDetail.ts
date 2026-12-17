import { useCallback, useEffect, useRef, useState } from 'react'
import { fileTypeOfExtension } from '#/shared/fileTypes'
import { sourceTooLarge } from '#/shared/fileViews'
import { useI18n } from '#/i18n'
import { useToast } from '#/components/ui/Toast'
import { deferOpen } from '#/viewer/device'
import type { ViewerStart } from '#/viewer/state'
import { converterOf, ERROR_CODES, formatOfExtension, isConvertFormat, type ErrorCode, type SourceFormat, type Stats } from '#/viewer/worker/protocol'
import { failureKey } from '../errors'
import { useSession } from '../session'
import { deviceFailureOf } from './deviceFailures'
import { reportDerivativeFailure, uploadDerivative } from './derivative'
import { uploadThumbnail } from './thumbnail'
import { isFullView, type AnyFileView } from './types'
import { useUploads } from './UploadProvider'
import { isPendingVersionOf, type UploadItem } from './uploadItem'

export type FileDetailState =
  | { readonly status: 'loading' }
  | { readonly status: 'missing' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly file: AnyFileView }

/** The reason a too_large file has no 3D for this caller: the limit when the source is over it, else the GLB cap. */
const tooLargeText = (t: ReturnType<typeof useI18n>['t'], file: AnyFileView) =>
  sourceTooLarge(file) ? t('viewer.error.tooLarge', { size: `${Math.round(file.model.maxConvertBytes / (1024 * 1024))} MB` }) : t('viewer.derivativeTooLarge')

/** The code a failed derivative stored; an unknown one reads as "could not be read". */
export const storedCode = (code: string | null): ErrorCode => ERROR_CODES.find((known) => known === code) ?? 'corrupt'

/** How the 3D viewer starts for `file`: stored failure, session device failure, phone tap, or automatic open. */
export const viewerStartOf = (file: AnyFileView, format: SourceFormat | null, limited: boolean): ViewerStart => {
  const converts = format !== null && isConvertFormat(format)
  if (!converts || file.model.kind !== 'source') return 'auto'
  if (sourceTooLarge(file)) return { failed: 'too_large' }
  if (file.model.derivative?.state === 'failed') return { failed: storedCode(file.model.derivative.code) }
  const deviceFailed = deviceFailureOf(file.id, file.currentVersion.number)
  if (deviceFailed !== null) return { failed: deviceFailed }
  if (deferOpen(format, limited)) return 'phone'
  return 'auto'
}

/**
 * Why there is no 3D for this caller (docs/11 §8): no derivative yet (only an edit user's desktop open makes one), too
 * large, a failed conversion, or (only download is missing) the old "view only" note.
 */
export const noModelText = (t: ReturnType<typeof useI18n>['t'], file: AnyFileView) => {
  const derivative = file.model.derivative
  if (fileTypeOfExtension(file.extension) === undefined) return t('file.preview.note')
  if (derivative?.state === 'too_large') return tooLargeText(t, file)
  if (derivative?.state === 'failed') {
    const code = storedCode(derivative.code)
    return t(code === 'empty' ? 'viewer.error.empty' : code === 'timeout' || code === 'out_of_memory' ? 'viewer.error.device' : code === 'too_complex' ? 'viewer.error.tooComplex' : 'viewer.error.corrupt')
  }
  return t('viewer.notPrepared')
}

/**
 * Loads one file with latest-wins protection (C-M11), holds the Preparing state while this tab's upload queue converts
 * the file (docs/11 §2.5), reloads when a new version finishes uploading, and stores lazy thumbnails and GLB derivatives.
 */
export const useFileDetail = (workspaceId: string, fileId: string) => {
  const { t } = useI18n()
  const { call, expire } = useSession()
  const { toast } = useToast()
  const uploads = useUploads()
  const [state, setState] = useState<FileDetailState>({ status: 'loading' })
  const [versionKey, setVersionKey] = useState(0)

  // Latest wins (C-M11): the page stays mounted when `$id` changes (back/forward, the upload card's Open link), so an
  // answer for the previous file, or an older read of this one, must never land after a newer one.
  // A superseded read resolves only when the newest one has: callers that wait for "the file was read again" (the
  // Preparing hold) must wait for the answer that is actually applied, not for an older one that was dropped.
  const reads = useRef(0)
  const latest = useRef<Promise<void>>(Promise.resolve())
  const read = useCallback(
    (onError: 'show' | 'keep'): Promise<void> => {
      const mine = ++reads.current
      const done: Promise<void> = call('getFile', { workspaceId, fileId }).then((result) => {
        if (mine !== reads.current) return latest.current
        if (result.ok) setState({ status: 'ready', file: result.data })
        else if (result.error === 'Unauthenticated') expire()
        else if (onError === 'show') setState({ status: result.error === 'ResourceUnavailable' || result.error === 'PermissionDenied' ? 'missing' : 'error' })
      })
      latest.current = done
      return done
    },
    [call, expire, workspaceId, fileId],
  )
  const load = useCallback(() => read('show'), [read])

  useEffect(() => {
    setState({ status: 'loading' })
    void load()
  }, [load])
  // A reload while the page is in use (a pin met a newer version): a failure keeps the page and what is typed in it.
  const refresh = useCallback(() => read('keep'), [read])

  // The viewer rendered a thumbnail for a file without one (lazy path, docs/11 §9 5a): store it, then show it. The
  // endpoint stores on whatever is current when it lands, so a thumbnail of a version that is no longer current (or
  // with a new version on its way) is dropped.
  const shown = useRef<{ file: AnyFileView | null; uploading: readonly UploadItem[] }>({ file: null, uploading: [] })
  shown.current = { file: state.status === 'ready' ? state.file : null, uploading: uploads.items }
  const saveThumbnail = useCallback((targetId: string, version: number, blob: Blob) => {
    const still = (file: AnyFileView | null) => file !== null && file.id === targetId && file.currentVersion.number === version
    const pending = shown.current.uploading.some((item) => isPendingVersionOf(item, targetId))
    if (!still(shown.current.file) || pending) return
    void uploadThumbnail(targetId, version, blob).then((stored) => {
      if (stored) setState((current) => (current.status === 'ready' && still(current.file) ? { status: 'ready', file: { ...current.file, thumbnailAvailable: true } } : current))
    })
  }, [])

  // The viewer converted the source and wrote its GLB (docs/11 §2.5 lazy path): store it in the background, unless the
  // version moved on meanwhile (the server refuses that too). The page keeps showing the model it has (`file.model`
  // stays, so the viewer does not reopen); the scene record is read again, since a model with a stored GLB may now be
  // edited (and offer an earlier version's colours). `sceneReload` is set once the scene hook has run.
  const sceneReload = useRef<() => void>(() => {})
  const saveDerivative = useCallback((targetId: string, version: number, extension: string, glb: ArrayBuffer, stats: Stats) => {
    const format = formatOfExtension(extension)
    const pending = shown.current.uploading.some((item) => isPendingVersionOf(item, targetId))
    const still = () => shown.current.file?.id === targetId && shown.current.file.currentVersion.number === version
    if (format === null || pending || !still()) return
    void uploadDerivative({ fileId: targetId, version, glb, stats, converter: converterOf(format) }).then((result) => {
      if (result === 'ready' && still()) sceneReload.current()
    })
  }, [])
  const recordFailure = useCallback((targetId: string, version: number, code: ErrorCode) => {
    void reportDerivativeFailure({ fileId: targetId, version, code })
  }, [])

  // This tab's upload queue is converting the file (docs/11 §2.5): the page shows Preparing and starts no second
  // conversion; when the job ends (stored, failed or dropped) the file is read again, and Preparing stays until that
  // read has answered, so the viewer never mounts with the old model (it would convert again, even after a recorded
  // failure). `held` is set during render, so no commit sees the job ended and the hold not yet on.
  const preparingHere = state.status === 'ready' && uploads.preparing.has(state.file.id)
  const [held, setHeld] = useState<string | null>(null)
  if (preparingHere && held !== state.file.id) setHeld(state.file.id)
  useEffect(() => {
    if (held === null || preparingHere) return
    // Only the latest reload releases the hold: a new job (or a new load) marks this one stale.
    let stale = false
    void load().finally(() => {
      if (!stale) setHeld((current) => (current === held ? null : current))
    })
    return () => {
      stale = true
    }
  }, [held, preparingHere, load])

  // A new version of this file finished uploading (or its thumbnail or GLB was stored): the file card and the version
  // list change. Uploads of other files in this tab do not touch the page.
  const finishedHere = uploads.finishedFor.get(fileId) ?? 0
  useEffect(() => {
    if (finishedHere > 0) {
      void load()
      setVersionKey((key) => key + 1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a newly finished upload reloads, not a new `load`
  }, [finishedHere])

  const shownFile = state.status === 'ready' ? state.file : null
  const shownFormat = shownFile === null ? null : formatOfExtension(shownFile.extension)
  const preparingModel = shownFile !== null && shownFormat !== null && isConvertFormat(shownFormat) && shownFile.model.kind !== 'derivative' && (preparingHere || held === shownFile.id)
  const modelKey = shownFile === null ? null : `${shownFile.id}:${shownFile.currentVersion.number}${preparingModel ? ':preparing' : ''}`

  const toggleStar = useCallback(
    (file: AnyFileView) => {
      if (!isFullView(file)) return
      const next = !file.starred
      setState({ status: 'ready', file: { ...file, starred: next } })
      void call(next ? 'starFile' : 'unstarFile', { workspaceId, fileId: file.id }).then((result) => {
        if (!result.ok) {
          setState({ status: 'ready', file })
          toast({ title: t('files.star.error'), tone: 'danger' })
        }
      })
    },
    [call, workspaceId, toast, t],
  )
  const trashFile = useCallback(
    (file: AnyFileView, onTrashed: () => void) => {
      void call('trashFile', { workspaceId, fileId: file.id }).then((result) => {
        if (!result.ok) return toast({ title: t(failureKey(result)), tone: 'danger' })
        toast({ title: t('file.trashed', { name: file.name }) })
        onTrashed()
      })
    },
    [call, workspaceId, toast, t],
  )

  return {
    state,
    setState,
    shownFile,
    shown,
    preparingModel,
    modelKey,
    versionKey,
    bumpVersionKey: useCallback(() => setVersionKey((key) => key + 1), []),
    load,
    refresh,
    saveThumbnail,
    saveDerivative,
    recordFailure,
    sceneReload,
    uploads,
    toggleStar,
    trashFile,
  }
}
