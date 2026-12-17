import { useEffect, useMemo, useState } from 'react'
import type { CommentView, PendingPin } from '#/shared/fileViews'
import type { PinMark } from '#/viewer/tools/types'
import { chainOf, findNode, isUnder, type OutlineNode } from '#/viewer/tree/outline'
import { useComments, type CommentPins } from '../FileTabs'
import { pathNames, type Namer } from './names'
import type { useTools } from './useTools'

/**
 * Comment pins on the 3D canvas (docs/11 §4.3, B3): owns the file's comments, the pending pin being placed, active
 * selection, visibility toggle, pin numbering for the open version, and syncing marks into the viewer tools.
 */
export const useStudioPins = ({
  workspaceId,
  fileId,
  modelKey,
  shownVersion,
  modelOpen,
  outline,
  nameOf,
  hidden,
  isolated,
  tools,
  onSelectNode,
  onUnhide,
  onClearIsolation,
  onRefresh,
  onOpenComments,
}: {
  readonly workspaceId: string
  readonly fileId: string
  readonly modelKey: string | null
  readonly shownVersion: number
  readonly modelOpen: boolean
  readonly outline: OutlineNode | null
  readonly nameOf: Namer
  readonly hidden: ReadonlySet<string>
  readonly isolated: string | null
  readonly tools: ReturnType<typeof useTools>
  readonly onSelectNode: (path: string) => void
  readonly onUnhide: (path: string) => void
  readonly onClearIsolation: () => void
  readonly onRefresh: () => void
  readonly onOpenComments: () => void
}) => {
  const comments = useComments(workspaceId, fileId)
  const [pendingPin, setPendingPin] = useState<PendingPin | null>(null)
  const [activeComment, setActiveComment] = useState<string | null>(null)
  const [showPins, setShowPins] = useState(true)
  const [pinsFor, setPinsFor] = useState(modelKey)
  if (pinsFor !== modelKey) {
    setPinsFor(modelKey)
    setPendingPin(null)
    setActiveComment(null)
  }

  // Pins of this version on parts this model has, numbered in comment order; the one being written comes last.
  const pinNumbers = useMemo(() => {
    const numbers = new Map<string, number>()
    if (outline === null) return numbers
    for (const comment of comments.items ?? [])
      if (comment.parentId === null && !comment.deleted && comment.anchor !== null && comment.versionNumber === shownVersion && findNode(outline, comment.anchor.path) !== null)
        numbers.set(comment.id, numbers.size + 1)
    return numbers
  }, [comments.items, outline, shownVersion])

  const marks = useMemo<PinMark[]>(() => {
    const out: PinMark[] = []
    if (showPins)
      for (const comment of comments.items ?? []) {
        const number = pinNumbers.get(comment.id)
        if (number !== undefined && comment.anchor !== null) out.push({ id: comment.id, label: String(number), path: comment.anchor.path, point: comment.anchor.point, active: comment.id === activeComment })
      }
    if (pendingPin !== null) out.push({ id: '', label: String(pinNumbers.size + 1), path: pendingPin.path, point: pendingPin.point, active: true })
    return out
  }, [comments.items, pinNumbers, showPins, pendingPin, activeComment])

  const wantPins = modelOpen && marks.length > 0
  // Pins an image may show (B8): the sent ones; the one being written stays off it.
  const sentPins = marks.some((mark) => mark.id !== '')
  const ensureTools = tools.ensure
  useEffect(() => {
    if (wantPins) void ensureTools()
  }, [wantPins, ensureTools])
  const liveTools = tools.tools
  useEffect(() => {
    liveTools?.pins.set(modelOpen ? marks : [])
  }, [liveTools, marks, modelOpen])
  useEffect(
    () =>
      liveTools?.pins.onSelect((commentId) => {
        setActiveComment(commentId)
        onOpenComments()
      }),
    [liveTools, onOpenComments],
  )

  const commentPins: CommentPins | undefined = modelOpen
    ? {
        version: shownVersion,
        numberOf: (comment: CommentView) => pinNumbers.get(comment.id) ?? null,
        where: (path: string) => (outline === null || findNode(outline, path) === null ? null : pathNames(outline, path, nameOf).map((step) => step.name).join(' › ')),
        hidden: (path: string) => chainOf(path).some((step) => hidden.has(step)) || (isolated !== null && !isUnder(path, isolated)),
        onShow: (path: string) => {
          for (const step of chainOf(path)) if (hidden.has(step)) onUnhide(step)
          if (isolated !== null && !isUnder(path, isolated)) onClearIsolation()
        },
        active: activeComment,
        onActivate: (comment: CommentView) => {
          setActiveComment(comment.id)
          if (comment.anchor !== null) onSelectNode(comment.anchor.path)
        },
        pending: pendingPin,
        pendingNumber: pinNumbers.size + 1,
        placing: tools.tool === 'pin',
        onPlace: () => tools.open('pin'),
        onClear: () => setPendingPin(null),
        onVersionChanged: onRefresh,
        show: showPins,
        onShowChange: setShowPins,
      }
    : undefined

  return {
    comments,
    commentPins,
    sentPins,
    startPendingPin: (pin: PendingPin) => {
      setPendingPin(pin)
      setActiveComment(null)
    },
  }
}
