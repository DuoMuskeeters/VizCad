import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { cx } from '#/components/ui/cx'
import { useToast } from '#/components/ui/Toast'
import { fileTypeOfExtension } from '#/shared/fileTypes'
import type { SceneView } from '#/shared/scene'
import { useI18n } from '#/i18n'
import { limitsConversion, readDeviceHints } from '#/viewer/device'
import type { StudioView } from '#/viewer/scene/studio'
import { findNode, isUnder, levelOf, namePaths, type OutlineNode } from '#/viewer/tree/outline'
import { editNode, hiddenOf, looksOf, matchPrevious, namesOf, type SceneEdit } from '#/viewer/tree/scene'
import type { ViewerApi } from '#/viewer/Viewer.client'
import { formatOfExtension, isConvertFormat } from '#/viewer/worker/protocol'
import { useWorkspace } from '../workspace'
import { useEscape } from '../useEscape'
import { forgetDeviceFailure } from './deviceFailures'
import type { FileSearch } from './fileSearch'
import { FileDetailBar, FileDetailDialogs, FileDetailFallback, Frame, StudioOverlay, ViewSwitch } from './FileDetailChrome'
import { FileDetailTabs, PhonePartsSheet, SceneEditPanel, SceneStatusBars } from './FileDetailPanels'
import { FileDetailStage } from './FileDetailStage'
import { startDownload } from './download'
import { formatBytes } from './format'
import { abilitiesOf, thumbnailUrl } from './types'
import { useFileDetail, viewerStartOf } from './useFileDetail'
import { baseName, makeNamer, pathNames } from './studio/names'
import { hiddenOn, initialStudio, studioReducer } from './studio/state'
import { createThumbnailStore } from './studio/thumbnails'
import { TreePanel } from './studio/TreePanel'
import { useWide } from './studio/useWide'
import { useScene } from './studio/useScene'
import { ToolCard } from './studio/Tools'
import { useStudioPins } from './studio/useStudioPins'
import { useTools } from './studio/useTools'

/**
 * The file page as the studio (docs/03 §2.5, D18, D23, docs/11 §4, B1): full width, the 3D viewer whenever `model` has
 * something for this caller; otherwise the thumbnail or file card with the reason; and the tabbed panel. An assembly
 * adds the parts tree, the folder view (`?view=parts`), selection, isolation (`?node=`) and hiding on this screen (B2).
 */
export const FileDetailPage = () => {
  const { t, locale } = useI18n()
  const { active } = useWorkspace()
  const { toast } = useToast()
  const navigate = useNavigate()
  const wide = useWide()
  const { id } = useParams({ from: '/app/files/$id' })
  const search = useSearch({ from: '/app/files/$id' })
  const detail = useFileDetail(active.id, id)
  const { state, setState, shownFile, shown, preparingModel, modelKey, versionKey, bumpVersionKey, load, refresh, saveThumbnail, saveDerivative, recordFailure, sceneReload, uploads, toggleStar, trashFile } = detail

  const [renaming, setRenaming] = useState(false)
  const [moving, setMoving] = useState(false)
  const [sharing, setSharing] = useState(search.share === true)
  const [tab, setTab] = useState('details')
  const limited = useMemo(() => limitsConversion(readDeviceHints()), [])

  const [studioState, dispatch] = useReducer(studioReducer, null, initialStudio)
  const { outline, ready: modelReady, selected, sheet, editing, stlPath, matchDismissed } = studioState
  const [treeOpen, setTreeOpen] = useState(true)
  const [panelOpen, setPanelOpen] = useState(true)
  const api = useRef<ViewerApi | null>(null)
  const [thumbnails] = useState(createThumbnailStore)

  if (studioState.key !== modelKey) dispatch({ type: 'reset', key: modelKey })
  const nodeParam = search.node
  const node = outline !== null && nodeParam !== undefined && findNode(outline, nodeParam) !== null ? nodeParam : null
  const stale = outline !== null && nodeParam !== undefined && node === null
  const partsView = search.view === 'parts'
  const isolated = !partsView && node !== null && node !== '0' ? node : null

  const openComments = useCallback(() => {
    setTab('comments')
    setPanelOpen(true)
  }, [])
  const onPinPlaced = useRef<(pin: { path: string; point: readonly [number, number, number] }) => void>(() => {})
  const tools = useTools(api, modelKey, wide, isolated, (pin) => onPinPlaced.current(pin), modelReady)

  const viewAfterIsolation = useRef<SceneView | null>(null)
  const applyToolsView = useRef(tools.applyView)
  applyToolsView.current = tools.applyView
  useEffect(() => {
    const view = viewAfterIsolation.current
    if (view === null) return
    viewAfterIsolation.current = null
    void applyToolsView.current(view)
  }, [isolated])

  useEffect(() => () => thumbnails.clear(), [modelKey, thumbnails])

  const scene = useScene(
    id,
    shownFile?.currentVersion.number ?? 0,
    shownFile === null ? '' : `${shownFile.model.kind}:${shownFile.model.bytes ?? 0}`,
    shownFile !== null && shownFile.model.kind !== 'none' && !preparingModel,
    undefined,
    () => toast({ title: t('studio.save.lost'), tone: 'danger' }),
  )
  sceneReload.current = scene.reload
  const sceneHidden = useMemo(() => hiddenOf(scene.body), [scene.body])
  const looks = useMemo(() => looksOf(scene.body), [scene.body])
  const renamed = useMemo(() => namesOf(scene.body), [scene.body])
  useEffect(() => thumbnails.clear(), [looks, thumbnails])
  const { localHidden, localShown } = studioState
  const hidden = useMemo(() => hiddenOn({ localHidden, localShown }, sceneHidden), [localHidden, localShown, sceneHidden])

  const isolatedHidden = isolated !== null && hidden.has(isolated)
  const unhidFor = useRef<string | null>(null)
  const sceneRead = scene.read
  useEffect(() => {
    if (unhidFor.current === isolated) return
    if (isolated !== null && !sceneRead) return
    unhidFor.current = isolated
    if (isolated !== null && isolatedHidden) dispatch({ type: 'toggleHidden', path: isolated, hiddenNow: true })
  }, [isolated, isolatedHidden, sceneRead])

  const tinted = editing ? null : selected
  const view = useMemo<StudioView>(() => ({ selected: tinted, isolated, hidden, looks }), [tinted, isolated, hidden, looks])
  const studio = useMemo(
    () => ({
      view,
      api,
      onOutline: (next: OutlineNode | null) => dispatch({ type: 'outline', outline: next }),
      onPick: (path: string | null) => dispatch({ type: 'select', path }),
      onReady: (ready: boolean) => {
        const file = shown.current.file
        if (ready && file !== null) forgetDeviceFailure(file.id, file.currentVersion.number)
        dispatch({ type: 'ready', ready })
      },
    }),
    [view, shown],
  )
  const setSelected = useCallback((path: string | null) => dispatch({ type: 'select', path }), [])
  const setSheet = useCallback((next: { level: string } | null) => dispatch({ type: 'sheet', sheet: next }), [])

  const go = useCallback(
    (next: { node?: string | null; view?: 'parts' | null }) => {
      const target: FileSearch = { ...search }
      delete target.share
      if (next.node !== undefined) {
        if (next.node === null) delete target.node
        else target.node = next.node
      }
      if (next.view !== undefined) {
        if (next.view === null) delete target.view
        else target.view = next.view
      }
      void navigate({ to: '/app/files/$id', params: { id }, search: target })
    },
    [navigate, id, search],
  )
  const leaveIsolationFor = useCallback((path: string) => {
    if (isolated !== null && isUnder(isolated, path)) go({ node: null })
  }, [isolated, go])
  const toggleHidden = useCallback(
    (path: string) => {
      const hiding = !hidden.has(path)
      dispatch({ type: 'toggleHidden', path, hiddenNow: !hiding })
      if (hiding) leaveIsolationFor(path)
    },
    [hidden, leaveIsolationFor],
  )
  const showAll = useCallback(() => dispatch({ type: 'showAll', sceneHidden }), [sceneHidden])
  const setStlPath = useCallback((path: string | null) => dispatch({ type: 'stl', path }), [])
  const setEditing = useCallback((on: boolean) => dispatch({ type: 'editing', editing: on }), [])
  const copyLink = useCallback(
    (path: string) => {
      const url = `${window.location.origin}/app/files/${encodeURIComponent(id)}?node=${path}`
      void (navigator.clipboard?.writeText(url) ?? Promise.reject(new Error('no clipboard'))).then(
        () => toast({ title: t('studio.copied'), tone: 'success' }),
        () => toast({ title: t('studio.copyFailed'), tone: 'danger' }),
      )
    },
    [id, toast, t],
  )
  const stlSource = useMemo(
    () => ({
      triangles: (path: string) => api.current?.triangles(path) ?? Promise.resolve(0),
      write: (path: string, centered: boolean, name: string) => api.current?.exportStl(path, centered, name) ?? Promise.resolve(null),
    }),
    [],
  )
  const drawThumbnail = useCallback((path: string, width: number, height: number) => api.current?.thumbnail(path, width, height) ?? Promise.resolve(null), [])

  const nameOf = useMemo(() => makeNamer(baseName(shownFile?.name ?? ''), t('studio.unnamed'), renamed), [shownFile?.name, t, renamed])
  const names = useMemo(() => (outline === null ? null : namePaths(outline)), [outline])
  const match = useMemo(
    () => (outline !== null && scene.answer?.previous && scene.answer.scene === null && scene.answer.canEdit ? matchPrevious(scene.answer.previous.body, outline) : null),
    [outline, scene.answer],
  )
  const editNodeLook = useCallback(
    (path: string, edit: SceneEdit) => {
      if (edit.hidden !== undefined) dispatch({ type: 'forget', path })
      scene.change(editNode(scene.body, path, edit, names?.get(path)))
      if (edit.hidden === true) leaveIsolationFor(path)
    },
    [scene, names, leaveIsolationFor],
  )

  const pins = useStudioPins({
    workspaceId: active.id,
    fileId: id,
    modelKey,
    shownVersion: shownFile?.currentVersion.number ?? 0,
    modelOpen: modelReady && outline !== null,
    outline,
    nameOf,
    hidden,
    isolated,
    tools,
    onSelectNode: setSelected,
    onUnhide: useCallback((step: string) => dispatch({ type: 'toggleHidden', path: step, hiddenNow: true }), []),
    onClearIsolation: useCallback(() => go({ node: null }), [go]),
    onRefresh: useCallback(() => void refresh(), [refresh]),
    onOpenComments: openComments,
  })
  onPinPlaced.current = (pin) => {
    pins.startPendingPin({ path: pin.path, point: pin.point, version: shownFile?.currentVersion.number ?? 0 })
    openComments()
  }

  const openTool = tools.open
  useEffect(() => {
    if (tools.tool !== null) setSheet(null)
  }, [tools.tool, setSheet])
  useEffect(() => {
    if (sheet !== null) openTool(null)
  }, [sheet, openTool])
  const folderShown = search.view === 'parts'
  useEffect(() => {
    if (folderShown) openTool(null)
  }, [folderShown, openTool])
  useEscape(sheet !== null, () => setSheet(null))

  if (state.status !== 'ready') return <FileDetailFallback status={state.status} onRetry={() => void load()} />

  const loaded = state.file
  const can = abilitiesOf(loaded)
  const typeLabel = fileTypeOfExtension(loaded.extension)?.label ?? loaded.extension.toUpperCase()
  const format = formatOfExtension(loaded.extension)
  const thumbnail = loaded.thumbnailAvailable ? thumbnailUrl(loaded.id, loaded.currentVersion.number) : null
  const model = loaded.model
  const derivative = model.derivative
  const converts = format !== null && isConvertFormat(format)
  const storesDerivative = converts && model.kind === 'source' && can.edit && can.download && !limited
  const rebuilds = converts && model.kind === 'derivative' && can.edit && can.download && !limited
  const start = viewerStartOf(loaded, format, limited)

  const preparing = preparingModel
  const hasViewer = !preparing && model.kind !== 'none' && format !== null
  const parts = outline?.parts ?? derivative?.parts ?? 0
  const assembly = hasViewer && parts > 1
  const studioReady = assembly && modelReady && outline !== null
  const showFolder = studioReady && partsView
  const selectedNode = outline !== null && selected !== null ? findNode(outline, selected) : null
  const subtitle = assembly
    ? t('studio.subtitle', { type: typeLabel, size: formatBytes(loaded.size, locale), count: parts.toLocaleString(locale) })
    : `${typeLabel} · ${formatBytes(loaded.size, locale)}`

  const handlers = {
    onRename: () => setRenaming(true),
    onStar: () => toggleStar(loaded),
    onMove: () => setMoving(true),
    onShare: () => setSharing(true),
    onDownload: () => startDownload(loaded.id),
    onTrash: () => trashFile(loaded, () => void navigate({ to: '/app' })),
  }

  const modelOpen = hasViewer && modelReady && outline !== null
  const editReason = !wide ? t('studio.edit.desktop') : !can.edit ? t('studio.edit.noPermission') : scene.answer?.canEdit ? null : t('studio.edit.notReady')
  const stlReason = !wide ? t('studio.stl.desktop') : !can.download ? t('studio.stl.noPermission') : null
  const offer = wide && !matchDismissed && modelOpen ? match : null
  const isEditing = editing && editReason === null && modelOpen && offer === null
  const blocked = scene.status === 'conflict' || scene.status === 'version'
  const steps = outline !== null && isolated !== null ? pathNames(outline, isolated, nameOf) : []
  const views = scene.body.views
  const maxViews = scene.answer?.maxViews ?? 20
  const viewWriteReason = !wide ? t('views.saveDesktop')
    : !can.edit ? t('views.noPermission')
    : !scene.answer?.canEdit ? t('studio.edit.notReady')
    : blocked ? t('studio.conflict.title')
    : offer !== null ? t('studio.edit.answerMatch')
    : null
  const viewReason = viewWriteReason ?? (views.length >= maxViews ? t('views.limit', { count: maxViews }) : null)

  const saveView = (name: string) => {
    void tools.snapshot().then((shot) => {
      if (shot === null) return
      const next: SceneView = {
        id: crypto.randomUUID(),
        name,
        camera: shot.camera,
        ...(hidden.size > 0 ? { hidden: [...hidden] } : {}),
        ...(shot.section === undefined ? {} : { section: shot.section }),
        ...(isolated === null ? {} : { isolated }),
      }
      scene.change({ ...scene.body, views: [...scene.body.views, next] }, true)
    })
  }
  const applyView = (next: SceneView) => {
    dispatch({ type: 'viewHidden', hidden: new Set(next.hidden ?? []), sceneHidden })
    const target = next.isolated !== undefined && outline !== null && findNode(outline, next.isolated) !== null && next.isolated !== '0' ? next.isolated : null
    toast({ title: t('views.applied', { name: next.name }) })
    if (target === isolated) return void tools.applyView(next)
    viewAfterIsolation.current = next
    go({ node: target })
  }

  const endName = (path: string | null) => (outline === null || path === null ? '' : nameOf(findNode(outline, path) ?? outline))
  const overlay = modelOpen ? (
    <StudioOverlay
      fileName={loaded.name}
      wide={wide}
      selectedNode={selectedNode}
      nameOf={nameOf}
      endName={endName}
      hidden={hidden}
      isolated={isolated}
      steps={steps}
      stlReason={stlReason}
      tools={tools}
      sentPins={pins.sentPins}
      onIsolate={(path) => go({ node: path })}
      onGoNode={(path) => go({ node: path })}
      onToggleHidden={toggleHidden}
      onClearSelection={() => setSelected(null)}
      onOpenStl={setStlPath}
      onSaveView={viewReason === null ? () => saveView(t('views.default', { number: views.length + 1 })) : undefined}
    />
  ) : null

  const showTree = studioReady && wide && treeOpen && !showFolder && outline !== null
  const showPanel = !wide || panelOpen || isEditing

  return (
    <Frame
      bar={
        <FileDetailBar
          file={loaded}
          can={can}
          assembly={assembly}
          parts={parts}
          subtitle={subtitle}
          wide={wide}
          partsView={partsView}
          treeOpen={treeOpen}
          panelOpen={panelOpen}
          handlers={handlers}
          onChangeView={(on) => go({ view: on ? 'parts' : null })}
          onShare={() => setSharing(true)}
          onToggleTree={() => setTreeOpen((open) => !open)}
          onTogglePanel={() => setPanelOpen((open) => !open)}
        />
      }
      sub={assembly && !wide ? <ViewSwitch where="row" partsView={partsView} onChange={(on) => go({ view: on ? 'parts' : null })} /> : undefined}
    >
      <SceneStatusBars scene={scene} isEditing={isEditing} offer={offer} onDoneEditing={() => setEditing(false)} onDismissMatch={() => dispatch({ type: 'dismissMatch' })} />

      <div
        className={cx(
          'flex-1 app:grid app:min-h-0',
          showTree && showPanel ? 'app:grid-cols-[288px_minmax(0,1fr)_360px]'
            : showTree ? 'app:grid-cols-[288px_minmax(0,1fr)]'
            : showPanel ? 'app:grid-cols-[minmax(0,1fr)_360px]'
            : 'app:grid-cols-1',
        )}
      >
        {showTree && outline !== null ? (
          <TreePanel outline={outline} nameOf={nameOf} selected={selected} isolated={isolated} hidden={hidden} onSelect={setSelected} onToggleHidden={toggleHidden} onShowAll={showAll} onClose={() => setTreeOpen(false)} />
        ) : null}

        <main id="main" tabIndex={-1} className={cx('min-w-0 outline-none', wide ? 'h-full min-h-0' : 'px-3 pt-3', !hasViewer && !preparing && 'overflow-y-auto')}>
          <FileDetailStage
            file={loaded}
            can={can}
            format={format}
            thumbnail={thumbnail}
            start={start}
            preparing={preparing}
            hasViewer={hasViewer}
            storesDerivative={storesDerivative}
            rebuilds={rebuilds}
            limited={limited}
            uploadsAllowed={uploads.allowed}
            wide={wide}
            assembly={assembly}
            studioReady={studioReady}
            modelOpen={modelOpen}
            showFolder={showFolder}
            outline={outline}
            node={node}
            selected={selected}
            hidden={hidden}
            sheetOpen={sheet !== null}
            stlReason={stlReason}
            nameOf={nameOf}
            views={views}
            studio={studio}
            tools={tools}
            thumbnails={thumbnails}
            overlay={overlay}
            onSaveDerivative={(glb, stats) => saveDerivative(loaded.id, loaded.currentVersion.number, loaded.extension, glb, stats)}
            onRecordFailure={(code) => recordFailure(loaded.id, loaded.currentVersion.number, code)}
            onSaveThumbnail={(blob) => saveThumbnail(loaded.id, loaded.currentVersion.number, blob)}
            onUploadVersion={() => uploads.pick(loaded.id)}
            onLevel={(path) => go({ node: path })}
            onOpen3d={(path) => go({ view: null, node: path === '0' ? null : path })}
            onShowInAssembly={(path) => {
              setSelected(path)
              go({ view: null, node: null })
            }}
            onCopyLink={copyLink}
            onToggleHidden={toggleHidden}
            onShowAll={showAll}
            onDrawThumbnail={drawThumbnail}
            onOpenStl={setStlPath}
            onApplyView={applyView}
            onTogglePartsSheet={() => setSheet(sheet === null && outline !== null ? { level: levelOf(outline, isolated) } : null)}
          />
        </main>

        {showPanel ? (
          <aside className="min-w-0 px-4 pb-26 pt-4 app:h-full app:overflow-y-auto app:border-l app:border-line app:px-5 app:pb-8">
            {isEditing ? (
              <SceneEditPanel
                status={scene.status}
                selectedNode={selectedNode}
                outline={outline}
                nameOf={nameOf}
                entry={selectedNode === null ? undefined : scene.body.nodes[selectedNode.path]}
                fileColor={selectedNode === null ? null : (api.current?.colorOf(selectedNode.path) ?? null)}
                onEdit={editNodeLook}
              />
            ) : (
              <FileDetailTabs
                workspaceId={active.id}
                file={loaded}
                can={can}
                tab={tab}
                onTabChange={setTab}
                stale={stale}
                showFolder={showFolder}
                studioReady={studioReady}
                modelOpen={modelOpen}
                wide={wide}
                outline={outline}
                selectedNode={selectedNode}
                nameOf={nameOf}
                looks={looks}
                selectedSize={selectedNode === null ? undefined : api.current?.sizeOf(selectedNode.path)}
                isolated={isolated}
                hidden={hidden}
                stlReason={stlReason}
                editReason={editReason}
                blocked={blocked}
                hasOffer={offer !== null}
                views={views}
                viewReason={viewReason}
                viewWriteReason={viewWriteReason}
                comments={pins.comments}
                commentPins={modelOpen ? pins.commentPins : undefined}
                versionKey={versionKey}
                onIsolate={(path) => go({ node: path })}
                onWhole={() => go({ node: null })}
                onToggleHidden={toggleHidden}
                onOpenStl={setStlPath}
                onCopyLink={copyLink}
                onStartEdit={() => setEditing(true)}
                onApplyView={applyView}
                onSaveView={saveView}
                onDeleteView={(viewId) => scene.change({ ...scene.body, views: views.filter((v) => v.id !== viewId) }, true)}
                onRestored={() => {
                  void load()
                  bumpVersionKey()
                }}
              />
            )}
          </aside>
        ) : null}
      </div>

      {sheet !== null && outline !== null && !wide ? (
        <PhonePartsSheet outline={outline} nameOf={nameOf} level={sheet.level} selected={selected} hidden={hidden} onLevel={(level) => setSheet({ level })} onSelect={setSelected} onToggleHidden={toggleHidden} onShowAll={showAll} onClose={() => setSheet(null)} />
      ) : null}

      {!wide && modelOpen && !showFolder ? <ToolCard tools={tools} wide={false} fileName={loaded.name} nameOf={endName} pins={pins.sentPins} /> : null}

      <FileDetailDialogs
        workspaceId={active.id}
        file={loaded}
        canShare={can.share}
        renaming={renaming}
        moving={moving}
        sharing={sharing}
        stlPath={stlPath}
        stlReason={stlReason}
        outline={outline}
        nameOf={nameOf}
        stlSource={stlSource}
        onCloseRename={() => setRenaming(false)}
        onRenamed={(name) => {
          setState({ status: 'ready', file: { ...loaded, name } })
          toast({ title: t('files.rename.done', { name }), tone: 'success' })
          setRenaming(false)
        }}
        onCloseMove={() => setMoving(false)}
        onMoved={() => {
          toast({ title: t('files.move.done', { name: loaded.name }), tone: 'success' })
          setMoving(false)
          void load()
        }}
        onCloseStl={() => setStlPath(null)}
        onStlFailed={() => toast({ title: t('studio.stl.failed'), tone: 'danger' })}
        onCloseShare={() => setSharing(false)}
      />
    </Frame>
  )
}
