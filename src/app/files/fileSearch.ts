import { isNodePath } from '#/viewer/tree/nodePath'

/**
 * Search params of `/app/files/$id`. Kept apart from FileDetailPage: `validateSearch` stays in the client entry chunk,
 * and importing it from the page would put the whole file page on every route (docs/12 §7.5).
 * `?node=` (docs/11 §1.3) and `?view=parts` (the folder view).
 */
export type FileSearch = { share?: boolean; node?: string; view?: 'parts' }

export const validateFileSearch = (search: Record<string, unknown>): FileSearch => ({
  ...(search['share'] === true || search['share'] === 'true' ? { share: true } : {}),
  ...(isNodePath(search['node']) ? { node: search['node'] } : {}),
  ...(search['view'] === 'parts' ? { view: 'parts' as const } : {}),
})
