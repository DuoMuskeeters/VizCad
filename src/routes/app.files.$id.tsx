import { createFileRoute } from '@tanstack/react-router'
import { noindexHead } from '#/shared/noindexHead'
import { FileDetailPage } from '#/app/files/FileDetailPage'
import { validateFileSearch } from '#/app/files/fileSearch'

export const Route = createFileRoute('/app/files/$id')({
  head: noindexHead('VizCad'),
  validateSearch: validateFileSearch,
  component: FileDetailPage,
})
