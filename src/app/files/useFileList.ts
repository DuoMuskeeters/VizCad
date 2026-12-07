import type { AnyFileView, FileFilter, FileSort } from './types'
import { usePagedList } from '../usePagedList'

export type FileQuery = {
  readonly filter: FileFilter
  readonly query: string
  readonly sort: FileSort
  readonly direction: 'asc' | 'desc'
}

/** The paged `listFiles` result for one filter/search/sort (the shared paged-list behaviour, `usePagedList`). */
export const useFileList = (workspaceId: string, query: FileQuery, projectId?: string) => {
  const text = query.query.trim()
  return usePagedList<AnyFileView>('listFiles', {
    workspaceId,
    filter: query.filter,
    sort: query.sort,
    direction: query.direction,
    limit: 30,
    ...(text === '' ? {} : { query: text }),
    ...(projectId === undefined ? {} : { projectId }),
  })
}
