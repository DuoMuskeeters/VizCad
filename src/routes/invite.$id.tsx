import { createFileRoute } from '@tanstack/react-router'
import { noindexHead } from '#/shared/noindexHead'
import { InvitePage } from '#/app/invite/InvitePage'

export const Route = createFileRoute('/invite/$id')({
  // Client-rendered (CPU budget): the server answers with the shell only. Children of /app inherit this.
  ssr: false,
  head: noindexHead('Invitation'),
  component: InviteRoute,
})

function InviteRoute() {
  const { id } = Route.useParams()
  return <InvitePage invite={{ kind: 'member', id }} />
}
