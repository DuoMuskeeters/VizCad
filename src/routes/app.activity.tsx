import { createFileRoute } from '@tanstack/react-router'
import { noindexHead } from '#/shared/noindexHead'
import { ActivityPage } from '#/app/activity/ActivityPage'

export const Route = createFileRoute('/app/activity')({
  head: noindexHead('Activity'),
  component: ActivityPage,
})
