import { lazy, Suspense, type ReactNode } from 'react'
import { createClientOnlyFn } from '@tanstack/react-start'
import { Download, FileDown } from 'lucide-react'
import { Button } from '#/components/ui/Button'
import { MenuItem } from '#/components/ui/Menu'
import { useI18n } from '#/i18n'
import type { SceneView } from '#/shared/scene'
import { canMakeThumbnail } from '#/viewer/device'
import type { ViewerStart } from '#/viewer/state'
import { levelOf, type OutlineNode } from '#/viewer/tree/outline'
import type { ViewerStudio } from '#/viewer/Viewer.client'
import type { ErrorCode, SourceFormat, Stats } from '#/viewer/worker/protocol'
import { rememberDeviceFailure } from './deviceFailures'
import { startDownload } from './download'
import { PreparingStage, StaticPreviewStage, ViewerFallback } from './FileDetailChrome'
import { contentUrl, modelUrl, type AnyFileView, type FileAbilities } from './types'
import { FolderView } from './studio/FolderView'
import type { Namer } from './studio/names'
import type { ThumbnailStore } from './studio/thumbnails'
import { desktopOnlyIcons, StudioToolbar } from './studio/Tools'
import type { useTools } from './studio/useTools'

/** The viewer chunk (three.js) loads only here, on the client: the server build never sees it (app routes have no SSR). */
const loadViewer = createClientOnlyFn(() => import('#/viewer/Viewer.client'))
const Viewer = lazy(loadViewer)

export const FileDetailStage = ({
  file,
  can,
  format,
  thumbnail,
  start,
  preparing,
  hasViewer,
  storesDerivative,
  rebuilds,
  limited,
  uploadsAllowed,
  wide,
  assembly,
  studioReady,
  modelOpen,
  showFolder,
  outline,
  node,
  selected,
  hidden,
  sheetOpen,
  stlReason,
  nameOf,
  views,
  studio,
  tools,
  thumbnails,
  overlay,
  onSaveDerivative,
  onRecordFailure,
  onSaveThumbnail,
  onUploadVersion,
  onLevel,
  onOpen3d,
  onShowInAssembly,
  onCopyLink,
  onToggleHidden,
  onShowAll,
  onDrawThumbnail,
  onOpenStl,
  onApplyView,
  onTogglePartsSheet,
}: {
  readonly file: AnyFileView
  readonly can: FileAbilities
  readonly format: SourceFormat | null
  readonly thumbnail: string | null
  readonly start: ViewerStart
  readonly preparing: boolean
  readonly hasViewer: boolean
  readonly storesDerivative: boolean
  readonly rebuilds: boolean
  readonly limited: boolean
  readonly uploadsAllowed: boolean
  readonly wide: boolean
  readonly assembly: boolean
  readonly studioReady: boolean
  readonly modelOpen: boolean
  readonly showFolder: boolean
  readonly outline: OutlineNode | null
  readonly node: string | null
  readonly selected: string | null
  readonly hidden: ReadonlySet<string>
  readonly sheetOpen: boolean
  readonly stlReason: string | null
  readonly nameOf: Namer
  readonly views: readonly SceneView[]
  readonly studio: ViewerStudio
  readonly tools: ReturnType<typeof useTools>
  readonly thumbnails: ThumbnailStore
  readonly overlay: ReactNode
  readonly onSaveDerivative: (glb: ArrayBuffer, stats: Stats) => void
  readonly onRecordFailure: (code: ErrorCode) => void
  readonly onSaveThumbnail: (blob: Blob) => void
  readonly onUploadVersion: () => void
  readonly onLevel: (path: string) => void
  readonly onOpen3d: (path: string) => void
  readonly onShowInAssembly: (path: string) => void
  readonly onCopyLink: (path: string) => void
  readonly onToggleHidden: (path: string) => void
  readonly onShowAll: () => void
  readonly onDrawThumbnail: (path: string, width: number, height: number) => Promise<Blob | null>
  readonly onOpenStl: (path: string) => void
  readonly onApplyView: (view: SceneView) => void
  readonly onTogglePartsSheet: () => void
}) => {
  const { t } = useI18n()
  if (preparing) return <PreparingStage file={file} thumbnail={thumbnail} wide={wide} />
  if (!hasViewer) return <StaticPreviewStage file={file} thumbnail={thumbnail} />

  const { model } = file
  const derivative = model.derivative
  return (
    <>
      {showFolder && outline !== null ? (
        <FolderView
          outline={outline}
          nameOf={nameOf}
          level={levelOf(outline, node)}
          wide={wide}
          selected={selected}
          hidden={hidden}
          onLevel={onLevel}
          onOpen3d={onOpen3d}
          onShowInAssembly={onShowInAssembly}
          onCopyLink={onCopyLink}
          onToggleHidden={onToggleHidden}
          onShowAll={onShowAll}
          thumbnail={onDrawThumbnail}
          thumbnails={thumbnails}
          menuExtra={(item) => (
            <MenuItem icon={<FileDown />} onSelect={() => onOpenStl(item.path)} {...(stlReason === null ? {} : { disabledReason: stlReason })}>
              {t('studio.stl.open')}
            </MenuItem>
          )}
        />
      ) : null}
      <Suspense fallback={<ViewerFallback src={thumbnail} fill={wide} />}>
        <Viewer
          key={`${file.id}:${file.currentVersion.number}`}
          name={file.name}
          extension={file.extension}
          size={file.size}
          url={modelUrl(file.id)}
          thumbnailUrl={thumbnail}
          start={start}
          source={model.kind === 'derivative' ? 'derivative' : 'source'}
          modelBytes={model.bytes}
          maxConvertBytes={model.maxConvertBytes}
          retryAlways={storesDerivative && derivative?.state === 'failed'}
          onDerivative={storesDerivative || rebuilds ? onSaveDerivative : undefined}
          onConvertFailed={storesDerivative || rebuilds ? onRecordFailure : undefined}
          onDeviceFailed={(code) => rememberDeviceFailure(file.id, file.currentVersion.number, code)}
          rebuildUrl={rebuilds ? contentUrl(file.id) : undefined}
          onThumbnail={!file.thumbnailAvailable && can.edit && format !== null && canMakeThumbnail(format, file.size, limited, model.maxConvertBytes) ? onSaveThumbnail : undefined}
          onUploadVersion={can.edit && uploadsAllowed ? onUploadVersion : undefined}
          downloadAction={
            <Button onClick={() => startDownload(file.id)}>
              <Download aria-hidden className="size-4.5" />
              {t('file.download')}
            </Button>
          }
          studio={studio}
          frameClassName={wide ? 'h-full' : undefined}
          overlay={overlay}
          hidden={showFolder}
          toolbar={(controls) => (
            <StudioToolbar
              controls={controls}
              wide={wide}
              tools={tools}
              pins={can.comment && modelOpen}
              savedViews={modelOpen ? views.map((v) => ({ id: v.id, name: v.name, onApply: () => onApplyView(v) })) : undefined}
              parts={
                assembly && !wide
                  ? { open: sheetOpen, onToggle: onTogglePartsSheet, disabledReason: studioReady ? undefined : t('viewer.tool.notReady') }
                  : undefined
              }
              desktopOnly={
                wide
                  ? undefined
                  : [
                      { key: 'edit', label: t('studio.edit.open'), icon: desktopOnlyIcons.edit, reason: can.edit ? t('studio.edit.desktop') : t('studio.edit.noPermission') },
                      { key: 'stl', label: t('studio.stl.open'), icon: desktopOnlyIcons.stl, reason: can.download ? t('studio.stl.desktop') : t('studio.stl.noPermission') },
                    ]
              }
            />
          )}
        />
      </Suspense>
    </>
  )
}
