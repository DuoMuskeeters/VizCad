import type { ReactNode } from 'react'
import { Box, FileDown, Paintbrush, X } from 'lucide-react'
import { Avatar } from '#/components/ui/Avatar'
import { Badge } from '#/components/ui/Badge'
import { Button, IconButton } from '#/components/ui/Button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#/components/ui/Tabs'
import { fileTypeOfExtension } from '#/shared/fileTypes'
import { EMPTY_SCENE, type SceneNode, type SceneView } from '#/shared/scene'
import { useI18n } from '#/i18n'
import type { NodeLook } from '#/viewer/scene/studio'
import { outlineShape, type OutlineNode } from '#/viewer/tree/outline'
import type { matchPrevious, SceneEdit } from '#/viewer/tree/scene'
import { ActivityTab, CommentsTab, VersionsTab, type CommentPins, type useComments } from './FileTabs'
import { formatBytes, formatDateTime } from './format'
import { isFullView, type AnyFileView, type FileAbilities } from './types'
import { counted, formatSize, pathNames, type Namer } from './studio/names'
import { PartsList } from './studio/PartsList'
import { SavedViews } from './studio/SavedViews'
import { Chip, ConflictBar, EditBar, MatchBar, NodeEditor, SaveState, UnsavedBar } from './studio/SceneEdit'
import type { SaveStatus, SceneState } from './studio/useScene'

const Row = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <>
    <dt className="text-base text-text-3">{label}</dt>
    <dd className="min-w-0 break-words text-base">{children}</dd>
  </>
)

export const FileDetailsList = ({ file, outline }: { readonly file: AnyFileView; readonly outline: OutlineNode | null }) => {
  const { t, locale } = useI18n()
  const label = fileTypeOfExtension(file.extension)?.label ?? file.extension.toUpperCase()
  const shape = outline !== null && outline.parts > 1 ? outlineShape(outline) : null
  const number = (n: number) => n.toLocaleString(locale)
  return (
    <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-4 gap-y-3 py-1">
      <Row label={t('file.details.format')}>{label}</Row>
      <Row label={t('file.details.size')}>{formatBytes(file.size, locale)}</Row>
      {outline !== null && shape !== null ? (
        <>
          <Row label={t('studio.details.content')}>{t('studio.details.contentValue', { count: number(outline.parts) })}</Row>
          <Row label={t('studio.details.levels')}>{counted(t, locale, 'studio.details.levelsValue', shape.depth, { assemblies: counted(t, locale, 'studio.assemblies', shape.assemblies) })}</Row>
        </>
      ) : null}
      <Row label={t('file.details.version')}>
        <span className="inline-flex items-center gap-2">
          {file.currentVersion.number}
          <Badge tone="accent">{t('file.details.current')}</Badge>
        </span>
      </Row>
      {isFullView(file) ? (
        <>
          {file.currentVersion.uploadedBy ? (
            <Row label={t('file.details.uploader')}>
              <span className="inline-flex items-center gap-2">
                <Avatar name={file.currentVersion.uploadedBy.displayName} size="xs" decorative />
                {file.currentVersion.uploadedBy.displayName}
              </span>
            </Row>
          ) : null}
          <Row label={t('file.details.created')}>{formatDateTime(file.createdAt, locale)}</Row>
          <Row label={t('file.details.modified')}>{formatDateTime(file.updatedAt, locale)}</Row>
          <Row label={t('file.details.project')}>{file.projectName ?? <span className="text-text-3">{t('file.details.noProject')}</span>}</Row>
        </>
      ) : (
        <>
          <Row label={t('file.details.sharedBy')}>{file.sharedBy.displayName}</Row>
          <Row label={t('file.details.modified')}>{formatDateTime(file.updatedAt, locale)}</Row>
        </>
      )}
    </dl>
  )
}

export const SelectionCard = ({
  node,
  outline,
  nameOf,
  looks,
  size,
  isolated,
  hidden,
  stlReason,
  onIsolate,
  onWhole,
  onToggleHidden,
  onOpenStl,
  onCopyLink,
}: {
  readonly node: OutlineNode
  readonly outline: OutlineNode | null
  readonly nameOf: Namer
  readonly looks: ReadonlyMap<string, NodeLook>
  readonly size: readonly [number, number, number] | null | undefined
  readonly isolated: string | null
  readonly hidden: ReadonlySet<string>
  readonly stlReason: string | null
  readonly onIsolate: (path: string) => void
  readonly onWhole: () => void
  readonly onToggleHidden: (path: string) => void
  readonly onOpenStl: (path: string) => void
  readonly onCopyLink: (path: string) => void
}) => {
  const { t, locale } = useI18n()
  const ownColor = looks.get(node.path)?.color
  return (
    <section aria-label={t('studio.selected', { name: nameOf(node) })} className="mb-5 grid gap-3 rounded-lg border border-line p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
          <Box aria-hidden className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="break-words text-md font-semibold">{nameOf(node)}</p>
          <p className="text-sm text-text-2">{node.children.length > 0 ? counted(t, locale, 'studio.kind.assembly', node.parts) : t('studio.kind.part')}</p>
        </div>
      </div>
      <dl className="grid grid-cols-[90px_minmax(0,1fr)] gap-x-3 gap-y-2 text-base">
        <dt className="text-text-3">{t('studio.sel.path')}</dt>
        <dd className="min-w-0 break-words">{outline === null ? '' : pathNames(outline, node.path, nameOf).map((step) => step.name).join(' › ')}</dd>
        <dt className="text-text-3">{t('studio.sel.color')}</dt>
        <dd className="flex min-w-0 items-center gap-2">
          {ownColor ? (
            <>
              <Chip color={ownColor} className="size-4" />
              {t('studio.sel.fromScene', { color: ownColor.toUpperCase() })}
            </>
          ) : (
            t('studio.sel.fromFile')
          )}
        </dd>
        {size ? (
          <>
            <dt className="text-text-3">{t('studio.sel.size')}</dt>
            <dd className="tabular-nums">{formatSize(size, locale)}</dd>
          </>
        ) : null}
      </dl>
      <div className="flex flex-wrap gap-2">
        {isolated === node.path ? (
          <Button onClick={onWhole}>{t('studio.path.whole')}</Button>
        ) : (
          <Button onClick={() => onIsolate(node.path)}>{t('studio.isolate')}</Button>
        )}
        <Button onClick={() => onToggleHidden(node.path)} aria-pressed={hidden.has(node.path)}>
          {hidden.has(node.path) ? t('studio.show') : t('studio.hide')}
        </Button>
        <Button onClick={() => onOpenStl(node.path)} {...(stlReason === null ? {} : { disabledReason: stlReason })}>
          <FileDown aria-hidden className="size-4.5" />
          {t('studio.stl.open')}
        </Button>
        <Button variant="ghost" onClick={() => onCopyLink(node.path)}>
          {t('studio.copyLink')}
        </Button>
      </div>
      <p className="text-sm text-text-2">{isolated !== null ? t('studio.backHint') : t('studio.local')}</p>
    </section>
  )
}

export const SceneEditPanel = ({
  status,
  selectedNode,
  outline,
  nameOf,
  entry,
  fileColor,
  onEdit,
}: {
  readonly status: SaveStatus
  readonly selectedNode: OutlineNode | null
  readonly outline: OutlineNode | null
  readonly nameOf: Namer
  readonly entry: SceneNode | undefined
  readonly fileColor: string | null
  readonly onEdit: (path: string, edit: SceneEdit) => void
}) => {
  const { t } = useI18n()
  return (
    <section aria-label={t('studio.edit.title')} className="grid gap-5">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold">{t('studio.edit.title')}</h2>
        <span className="ml-auto">
          <SaveState status={status} />
        </span>
      </div>
      {selectedNode === null ? (
        <p className="text-base text-text-2">{t('studio.edit.pick')}</p>
      ) : (
        <>
          <div className="min-w-0">
            <p className="break-words text-md font-semibold">{nameOf(selectedNode)}</p>
            <p className="text-sm text-text-2">{outline === null ? '' : pathNames(outline, selectedNode.path, nameOf).map((step) => step.name).join(' › ')}</p>
          </div>
          <NodeEditor node={selectedNode} entry={entry} fileColor={fileColor} onEdit={(edit) => onEdit(selectedNode.path, edit)} />
        </>
      )}
    </section>
  )
}

export const PhonePartsSheet = ({
  outline,
  nameOf,
  level,
  selected,
  hidden,
  onLevel,
  onSelect,
  onToggleHidden,
  onShowAll,
  onClose,
}: {
  readonly outline: OutlineNode
  readonly nameOf: Namer
  readonly level: string
  readonly selected: string | null
  readonly hidden: ReadonlySet<string>
  readonly onLevel: (level: string) => void
  readonly onSelect: (path: string) => void
  readonly onToggleHidden: (path: string) => void
  readonly onShowAll: () => void
  readonly onClose: () => void
}) => {
  const { t, locale } = useI18n()
  return (
    <section aria-label={t('studio.tree.label')} className="fixed inset-x-0 bottom-0 z-30 flex max-h-[58dvh] flex-col rounded-t-xl border-t border-line bg-bg shadow-pop">
      <div className="flex items-center gap-2 px-4 pt-3">
        <h2 className="text-lg font-semibold">{t('studio.tree.title')}</h2>
        <span className="text-sm text-text-3">{outline.parts.toLocaleString(locale)}</span>
        <IconButton label={t('studio.sheet.close')} className="ml-auto" onClick={onClose}>
          <X aria-hidden className="size-5" />
        </IconButton>
      </div>
      <div className="min-h-0 overflow-y-auto px-4 pb-6 pt-2">
        <PartsList
          outline={outline}
          nameOf={nameOf}
          level={level}
          onLevel={onLevel}
          selected={selected}
          hidden={hidden}
          onActivate={(picked) => onSelect(picked.path)}
          onToggleHidden={onToggleHidden}
          onShowAll={onShowAll}
        />
      </div>
    </section>
  )
}

export const SceneStatusBars = ({
  scene,
  isEditing,
  offer,
  onDoneEditing,
  onDismissMatch,
}: {
  readonly scene: SceneState
  readonly isEditing: boolean
  readonly offer: ReturnType<typeof matchPrevious> | null
  readonly onDoneEditing: () => void
  readonly onDismissMatch: () => void
}) => {
  if (scene.status === 'conflict' || scene.status === 'version')
    return <ConflictBar kind={scene.status} onReload={() => (scene.status === 'version' ? window.location.reload() : scene.reload())} />
  if (isEditing) return <EditBar status={scene.status} onDone={onDoneEditing} />
  if (offer !== null)
    return (
      <MatchBar
        version={scene.answer?.previous?.versionNumber ?? null}
        matched={offer.matched}
        unmatched={offer.unmatched}
        busy={scene.status === 'saving'}
        onApply={() => scene.change(offer.body, true)}
        onIgnore={() => {
          onDismissMatch()
          scene.change(EMPTY_SCENE, true)
        }}
      />
    )
  if (scene.status === 'error' || scene.status === 'tooLarge') return <UnsavedBar status={scene.status} onRetry={scene.retry} />
  return null
}

export const FileDetailTabs = ({
  workspaceId,
  file,
  can,
  tab,
  onTabChange,
  stale,
  showFolder,
  studioReady,
  modelOpen,
  wide,
  outline,
  selectedNode,
  nameOf,
  looks,
  selectedSize,
  isolated,
  hidden,
  stlReason,
  editReason,
  blocked,
  hasOffer,
  views,
  viewReason,
  viewWriteReason,
  comments,
  commentPins,
  versionKey,
  onIsolate,
  onWhole,
  onToggleHidden,
  onOpenStl,
  onCopyLink,
  onStartEdit,
  onApplyView,
  onSaveView,
  onDeleteView,
  onRestored,
}: {
  readonly workspaceId: string
  readonly file: AnyFileView
  readonly can: FileAbilities
  readonly tab: string
  readonly onTabChange: (tab: string) => void
  readonly stale: boolean
  readonly showFolder: boolean
  readonly studioReady: boolean
  readonly modelOpen: boolean
  readonly wide: boolean
  readonly outline: OutlineNode | null
  readonly selectedNode: OutlineNode | null
  readonly nameOf: Namer
  readonly looks: ReadonlyMap<string, NodeLook>
  readonly selectedSize: readonly [number, number, number] | null | undefined
  readonly isolated: string | null
  readonly hidden: ReadonlySet<string>
  readonly stlReason: string | null
  readonly editReason: string | null
  readonly blocked: boolean
  readonly hasOffer: boolean
  readonly views: readonly SceneView[]
  readonly viewReason: string | null
  readonly viewWriteReason: string | null
  readonly comments: ReturnType<typeof useComments>
  readonly commentPins: CommentPins | undefined
  readonly versionKey: number
  readonly onIsolate: (path: string) => void
  readonly onWhole: () => void
  readonly onToggleHidden: (path: string) => void
  readonly onOpenStl: (path: string) => void
  readonly onCopyLink: (path: string) => void
  readonly onStartEdit: () => void
  readonly onApplyView: (view: SceneView) => void
  readonly onSaveView: (name: string) => void
  readonly onDeleteView: (viewId: string) => void
  readonly onRestored: () => void
}) => {
  const { t } = useI18n()
  return (
    <section aria-label={t('file.tabs.label')} className="min-w-0">
      <Tabs value={tab} onValueChange={onTabChange}>
        <TabsList aria-label={t('file.tabs.label')}>
          <TabsTrigger value="details">{t('file.tabs.details')}</TabsTrigger>
          <TabsTrigger value="comments">{t('file.tabs.comments')}</TabsTrigger>
          <TabsTrigger value="activity">{t('file.tabs.activity')}</TabsTrigger>
          <TabsTrigger value="versions">{t('file.tabs.versions')}</TabsTrigger>
        </TabsList>
        <div className="pt-4">
          <TabsContent value="details">
            {stale ? <p className="mb-4 rounded-md bg-warn-soft px-3 py-2 text-base text-warn-text">{t('studio.stale')}</p> : null}
            {selectedNode !== null && !showFolder ? (
              <SelectionCard
                node={selectedNode}
                outline={outline}
                nameOf={nameOf}
                looks={looks}
                size={selectedSize}
                isolated={isolated}
                hidden={hidden}
                stlReason={stlReason}
                onIsolate={onIsolate}
                onWhole={onWhole}
                onToggleHidden={onToggleHidden}
                onOpenStl={onOpenStl}
                onCopyLink={onCopyLink}
              />
            ) : null}
            {modelOpen && !showFolder ? (
              <section className="mb-5 grid gap-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">{t('studio.view.label')}</h3>
                  <Button variant={editReason === null ? 'secondary' : 'ghost'} onClick={onStartEdit} {...(editReason === null && !blocked && !hasOffer ? {} : { disabledReason: editReason ?? (blocked ? t('studio.conflict.title') : t('studio.edit.answerMatch')) })}>
                    <Paintbrush aria-hidden className="size-4.5" />
                    {t('studio.edit.open')}
                  </Button>
                </div>
                <p className="text-sm text-text-2">{editReason !== null && !wide ? editReason : t('studio.local')}</p>
              </section>
            ) : null}
            {modelOpen && !showFolder ? (
              <SavedViews
                views={views}
                onApply={onApplyView}
                saving={wide && can.edit ? { reason: viewReason, canDelete: viewWriteReason === null, onSave: onSaveView, onDelete: onDeleteView } : undefined}
              />
            ) : null}
            <FileDetailsList file={file} outline={studioReady ? outline : null} />
            {showFolder ? (
              <div className="mt-5 grid gap-1.5">
                <h3 className="text-base font-semibold">{t('studio.about.title')}</h3>
                <p className="text-sm text-text-2">{t('studio.about.lead')}</p>
              </div>
            ) : null}
          </TabsContent>
          <TabsContent value="comments">
            <CommentsTab comments={comments} can={can} pins={commentPins} />
          </TabsContent>
          <TabsContent value="activity">
            <ActivityTab workspaceId={workspaceId} fileId={file.id} can={can} />
          </TabsContent>
          <TabsContent value="versions">
            <VersionsTab workspaceId={workspaceId} fileId={file.id} can={can} reloadKey={versionKey} onRestored={onRestored} />
          </TabsContent>
        </div>
      </Tabs>
    </section>
  )
}
