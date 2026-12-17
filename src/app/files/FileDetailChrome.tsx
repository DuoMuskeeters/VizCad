import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Box, ChevronLeft, Download, FileDown, FileQuestion, LayoutGrid, Loader2, PanelLeft, PanelRight, Share2 } from 'lucide-react'
import { Button, IconButton } from '#/components/ui/Button'
import { cx, fastTransition } from '#/components/ui/cx'
import { FileTile } from '#/components/ui/DataList'
import { EmptyState } from '#/components/ui/EmptyState'
import { InlineAlert } from '#/components/ui/Notice'
import { Skeleton } from '#/components/ui/Skeleton'
import { useI18n } from '#/i18n'
import { findNode, type OutlineNode } from '#/viewer/tree/outline'
import { MoveDialog, RenameDialog } from './FileDialogs'
import { FileMenu, type FileMenuHandlers } from './FileMenu'
import { ShareDialog } from './ShareDialog'
import { startDownload } from './download'
import { tileText } from './format'
import { isFullView, type AnyFileView, type FileAbilities } from './types'
import { UploadPill } from './UploadProvider'
import { noModelText } from './useFileDetail'
import { pathNames, type Namer } from './studio/names'
import { CanvasTool, PathBar, SelectionBar } from './studio/Overlays'
import { StlDialog } from './studio/StlDialog'
import { GestureHints, ToolCard, ToolHint } from './studio/Tools'
import type { useTools } from './studio/useTools'

/** What the viewer area shows while its chunk loads: the thumbnail on the canvas colour, like the viewer's own loading state. */
export const ViewerFallback = ({ src, fill }: { readonly src: string | null; readonly fill: boolean }) => (
  <div className={cx('grid min-w-0 gap-2', fill && 'h-full grid-rows-[minmax(0,1fr)_auto]')}>
    <div className={cx('relative overflow-hidden bg-canvas', fill ? 'h-full' : 'h-[min(62dvh,600px)] min-h-72 rounded-lg')}>
      {src ? <img src={src} alt="" className="absolute inset-0 size-full object-contain" /> : null}
    </div>
    <div className="h-11 app:h-9.5" />
  </div>
)

/**
 * The page frame (B1): full width, outside the app's menu, with the studio's own top bar and a skip link to `#main`
 * (every state has its `<main>`). `sub` is a second bar row for what does not fit next to the title below 360 px.
 */
export const Frame = ({ bar, sub, children }: { readonly bar: ReactNode; readonly sub?: ReactNode; readonly children: ReactNode }) => {
  const { t } = useI18n()
  return (
    <div className="flex min-h-dvh flex-col app:h-dvh">
      <a href="#main" className="sr-only z-50 rounded-md bg-bg px-3 py-2 font-medium text-text focus:not-sr-only focus:fixed focus:left-2 focus:top-2">
        {t('app.nav.skip')}
      </a>
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-1 border-b border-line bg-bg px-1.5 app:h-15 app:gap-2 app:px-4">{bar}</header>
      {sub ? <div className="flex shrink-0 justify-center border-b border-line bg-bg px-1.5 py-1 min-[360px]:hidden">{sub}</div> : null}
      {children}
    </div>
  )
}

/** `<main>` of the states without a file (loading, missing, error). */
const PlainMain = ({ children }: { readonly children: ReactNode }) => (
  <main id="main" tabIndex={-1} className="min-w-0 outline-none">
    {children}
  </main>
)

export const BackLink = ({ file }: { readonly file: AnyFileView | null }) => {
  const { t } = useI18n()
  const project = file !== null && isFullView(file) && file.projectId !== null ? { id: file.projectId, name: file.projectName ?? t('file.back') } : null
  const className = cx('inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md px-2 text-base text-text-2 hover:bg-hover hover:text-text app:h-9.5', fastTransition)
  const body = (label: string) => (
    <>
      <ChevronLeft aria-hidden className="size-5 shrink-0" />
      <span className="sr-only app:not-sr-only app:max-w-44 app:truncate">{label}</span>
    </>
  )
  return project ? (
    <Link to="/app/projects/$id" params={{ id: project.id }} className={className}>
      {body(project.name)}
    </Link>
  ) : (
    <Link to="/app" className={className}>
      {body(t('file.back'))}
    </Link>
  )
}

export const FileDetailFallback = ({ status, onRetry }: { readonly status: 'loading' | 'missing' | 'error'; readonly onRetry: () => void }) => {
  const { t } = useI18n()
  if (status === 'loading')
    return (
      <Frame bar={<BackLink file={null} />}>
        <PlainMain>
          <div role="status" aria-busy="true" aria-label={t('file.loading')} className="grid gap-4 p-4 app:grid-cols-[minmax(0,1fr)_360px] app:p-6">
            <Skeleton className="aspect-4/3 w-full" />
            <Skeleton className="h-80 w-full" />
          </div>
        </PlainMain>
      </Frame>
    )
  if (status === 'missing')
    return (
      <Frame bar={<BackLink file={null} />}>
        <PlainMain>
          <div className="px-4 py-10">
            <EmptyState
              icon={<FileQuestion />}
              title={t('file.notFound.title')}
              description={t('file.notFound.lead')}
              actions={
                <Button asChild>
                  <Link to="/app">{t('file.notFound.back')}</Link>
                </Button>
              }
            />
          </div>
        </PlainMain>
      </Frame>
    )
  return (
    <Frame bar={<BackLink file={null} />}>
      <PlainMain>
        <div className="px-4 py-10">
          <InlineAlert title={t('file.error.title')} action={<Button onClick={onRetry}>{t('common.retry')}</Button>}>
            {t('files.error.lead')}
          </InlineAlert>
        </div>
      </PlainMain>
    </Frame>
  )
}

export const ViewSwitch = ({ where, partsView, onChange }: { readonly where: 'bar' | 'row'; readonly partsView: boolean; readonly onChange: (parts: boolean) => void }) => {
  const { t } = useI18n()
  return (
    <nav aria-label={t('studio.view.label')} className={cx('flex shrink-0 rounded-lg bg-hover p-0.5', where === 'bar' && 'max-[359px]:hidden')}>
      {(
        [
          ['model', false, <Box key="i" aria-hidden className="size-4" />, t('studio.view.model')],
          ['parts', true, <LayoutGrid key="i" aria-hidden className="size-4" />, t('studio.view.parts')],
        ] as const
      ).map(([key, parts, icon, label]) => (
        <button
          key={key}
          type="button"
          aria-current={partsView === parts ? 'page' : undefined}
          onClick={() => onChange(parts)}
          className={cx(
            'inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-md px-2.5 text-base font-medium text-text-2 app:h-8.5',
            partsView === parts ? 'bg-bg text-text shadow-xs' : 'hover:text-text',
            fastTransition,
          )}
        >
          {icon}
          {/* The second row (below 360 px) has room for the words. */}
          <span className={where === 'row' ? undefined : 'sr-only app:not-sr-only'}>{label}</span>
        </button>
      ))}
    </nav>
  )
}

export const FileDetailBar = ({
  file,
  can,
  assembly,
  parts,
  subtitle,
  wide,
  partsView,
  treeOpen,
  panelOpen,
  handlers,
  onChangeView,
  onShare,
  onToggleTree,
  onTogglePanel,
}: {
  readonly file: AnyFileView
  readonly can: FileAbilities
  readonly assembly: boolean
  readonly parts: number
  readonly subtitle: string
  readonly wide: boolean
  readonly partsView: boolean
  readonly treeOpen: boolean
  readonly panelOpen: boolean
  readonly handlers: FileMenuHandlers
  readonly onChangeView: (parts: boolean) => void
  readonly onShare: () => void
  readonly onToggleTree: () => void
  readonly onTogglePanel: () => void
}) => {
  const { t, locale } = useI18n()
  return (
    <>
      <BackLink file={file} />
      <span aria-hidden className="hidden h-6 w-px bg-line app:block" />
      <div className="min-w-0 flex-1 px-1">
        <h1 className="truncate text-md font-semibold leading-tight app:text-lg">{file.name}</h1>
        {assembly ? (
          <p className="truncate text-sm text-text-2">
            <span className="hidden app:inline">{subtitle}</span>
            <span className="app:hidden">{t('studio.subtitleShort', { version: file.currentVersion.number, count: parts.toLocaleString(locale) })}</span>
          </p>
        ) : (
          <p className="truncate text-sm text-text-2">{subtitle}</p>
        )}
      </div>
      {assembly ? <ViewSwitch where="bar" partsView={partsView} onChange={onChangeView} /> : null}
      <div className="flex shrink-0 items-center gap-1 app:gap-2">
        <UploadPill />
        {wide ? (
          <>
            <Button onClick={() => startDownload(file.id)} {...(can.download ? {} : { disabledReason: t('files.reason.download') })}>
              <Download aria-hidden className="size-4.5" />
              {t('file.download')}
            </Button>
            <Button variant="primary" onClick={onShare} {...(can.share ? {} : { disabledReason: t('files.reason.share') })}>
              <Share2 aria-hidden className="size-4.5" />
              {t('file.share')}
            </Button>
          </>
        ) : (
          // Phone: Share as an icon; Download stays in the file menu (wireframe 13, 390 px).
          <IconButton variant="primary" label={t('file.share')} onClick={onShare} {...(can.share ? {} : { disabledReason: t('files.reason.share') })}>
            <Share2 aria-hidden className="size-4.5" />
          </IconButton>
        )}
        <FileMenu file={file} handlers={handlers} triggerClassName="size-11 app:size-9.5" />
        {assembly && wide ? (
          <IconButton label={treeOpen ? t('studio.tree.hide') : t('studio.tree.show')} aria-pressed={treeOpen} onClick={onToggleTree} className="aria-pressed:bg-accent-soft aria-pressed:text-accent">
            <PanelLeft aria-hidden className="size-4.5" />
          </IconButton>
        ) : null}
        {wide ? (
          <IconButton label={panelOpen ? t('studio.panel.hide') : t('studio.panel.show')} aria-pressed={panelOpen} onClick={onTogglePanel} className="aria-pressed:bg-accent-soft aria-pressed:text-accent">
            <PanelRight aria-hidden className="size-4.5" />
          </IconButton>
        ) : null}
      </div>
    </>
  )
}

export const PreparingStage = ({ file, thumbnail, wide }: { readonly file: AnyFileView; readonly thumbnail: string | null; readonly wide: boolean }) => {
  const { t } = useI18n()
  return (
    <section aria-label={file.name} className={cx('relative grid place-items-center overflow-hidden bg-canvas', wide ? 'h-full' : 'h-[min(62dvh,600px)] min-h-72 rounded-lg')}>
      {thumbnail ? <img src={thumbnail} alt="" className="absolute inset-0 size-full object-contain opacity-50" /> : null}
      <p role="status" className="relative flex items-center gap-3 rounded-lg bg-canvas/92 px-4 py-3 text-md text-canvas-text">
        <Loader2 aria-hidden className="size-4.5 shrink-0 text-brand motion-safe:animate-spin" />
        <span>{t('viewer.preparing')}</span>
        <span className="sr-only">{t('viewer.preparingLabel', { name: file.name })}</span>
      </p>
    </section>
  )
}

export const StaticPreviewStage = ({ file, thumbnail }: { readonly file: AnyFileView; readonly thumbnail: string | null }) => {
  const { t } = useI18n()
  return (
    <section aria-label={file.name} className="m-4 grid justify-items-center gap-4 rounded-lg border border-line bg-surface p-4 app:m-6 app:p-8">
      {thumbnail ? (
        <img src={thumbnail} alt={t('file.preview.alt', { name: file.name })} className="max-h-110 w-full max-w-160 rounded-md bg-canvas object-contain" />
      ) : (
        <div className="grid justify-items-center gap-3 py-10">
          <FileTile ext={tileText(file.extension)} className="size-20 text-sm" />
          <p className="text-md text-text-2">{t('file.preview.none')}</p>
        </div>
      )}
      <p className="max-w-md text-center text-sm text-text-3">{noModelText(t, file)}</p>
    </section>
  )
}

export const StudioOverlay = ({
  fileName,
  wide,
  selectedNode,
  nameOf,
  endName,
  hidden,
  isolated,
  steps,
  stlReason,
  tools,
  sentPins,
  onIsolate,
  onGoNode,
  onToggleHidden,
  onClearSelection,
  onOpenStl,
  onSaveView,
}: {
  readonly fileName: string
  readonly wide: boolean
  readonly selectedNode: OutlineNode | null
  readonly nameOf: Namer
  readonly endName: (path: string | null) => string
  readonly hidden: ReadonlySet<string>
  readonly isolated: string | null
  readonly steps: readonly { readonly path: string; readonly name: string }[]
  readonly stlReason: string | null
  readonly tools: ReturnType<typeof useTools>
  readonly sentPins: boolean
  readonly onIsolate: (path: string) => void
  readonly onGoNode: (path: string | null) => void
  readonly onToggleHidden: (path: string) => void
  readonly onClearSelection: () => void
  readonly onOpenStl: (path: string) => void
  readonly onSaveView?: (() => void) | undefined
}) => {
  const { t } = useI18n()
  return (
    <>
      {selectedNode !== null ? (
        <SelectionBar
          node={selectedNode}
          name={nameOf(selectedNode)}
          hidden={hidden.has(selectedNode.path)}
          isolated={isolated === selectedNode.path}
          onIsolate={() => onIsolate(selectedNode.path)}
          onToggleHidden={() => onToggleHidden(selectedNode.path)}
          onClear={onClearSelection}
          extra={
            stlReason === null ? (
              <CanvasTool label={t('studio.stl.open')} onClick={() => onOpenStl(selectedNode.path)}>
                <FileDown aria-hidden className="size-4.5" />
              </CanvasTool>
            ) : null
          }
        />
      ) : null}
      {isolated !== null && tools.tool !== 'measure' && tools.tool !== 'pin' ? <PathBar steps={steps} onGo={onGoNode} /> : null}
      {wide ? (
        <ToolCard tools={tools} wide fileName={fileName} nameOf={endName} below={selectedNode !== null} pins={sentPins} onSaveView={onSaveView} />
      ) : (
        <GestureHints />
      )}
      {tools.tool === 'measure' || tools.tool === 'pin' ? <ToolHint wide={wide} tool={tools.tool} /> : null}
    </>
  )
}

export const FileDetailDialogs = ({
  workspaceId,
  file,
  canShare,
  renaming,
  moving,
  sharing,
  stlPath,
  stlReason,
  outline,
  nameOf,
  stlSource,
  onCloseRename,
  onRenamed,
  onCloseMove,
  onMoved,
  onCloseStl,
  onStlFailed,
  onCloseShare,
}: {
  readonly workspaceId: string
  readonly file: AnyFileView
  readonly canShare: boolean
  readonly renaming: boolean
  readonly moving: boolean
  readonly sharing: boolean
  readonly stlPath: string | null
  readonly stlReason: string | null
  readonly outline: OutlineNode | null
  readonly nameOf: Namer
  readonly stlSource: {
    readonly triangles: (path: string) => Promise<number>
    readonly write: (path: string, centered: boolean, name: string) => Promise<Blob | null>
  }
  readonly onCloseRename: () => void
  readonly onRenamed: (name: string) => void
  readonly onCloseMove: () => void
  readonly onMoved: () => void
  readonly onCloseStl: () => void
  readonly onStlFailed: () => void
  readonly onCloseShare: () => void
}) => (
  <>
    {renaming ? <RenameDialog key={file.id} file={file} workspaceId={workspaceId} onClose={onCloseRename} onRenamed={onRenamed} /> : null}
    {moving ? <MoveDialog files={[file]} workspaceId={workspaceId} onClose={onCloseMove} onMoved={onMoved} /> : null}
    {stlPath !== null && outline !== null && stlReason === null ? (
      <StlDialog
        path={stlPath}
        name={nameOf(findNode(outline, stlPath) ?? outline)}
        where={pathNames(outline, stlPath, nameOf).map((step) => step.name).join(' › ')}
        source={stlSource}
        onClose={onCloseStl}
        onFailed={onStlFailed}
      />
    ) : null}
    {sharing && canShare ? <ShareDialog file={file} workspaceId={workspaceId} onClose={onCloseShare} /> : null}
  </>
)
