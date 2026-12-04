import { createFileRoute } from '@tanstack/react-router'
import { noindexHead } from '#/shared/noindexHead'
import { SharedPage } from '#/app/shared/SharedPage'

export const Route = createFileRoute('/app/shared')({
  head: noindexHead('Shared'),
  component: SharedPage,
})
