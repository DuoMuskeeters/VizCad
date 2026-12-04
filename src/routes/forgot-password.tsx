import { createFileRoute } from '@tanstack/react-router'
import { AuthSkeleton } from '#/auth/AuthSkeleton'
import { ForgotPasswordPage } from '#/auth/pages'
import { noindexHead } from '#/shared/noindexHead'

export const Route = createFileRoute('/forgot-password')({
  // Client-rendered (CPU budget, Free plan): the server sends the shell and a skeleton; head (noindex, title) is still rendered.
  ssr: false,
  pendingComponent: AuthSkeleton,
  head: noindexHead('Reset password'),
  component: ForgotPasswordPage,
})
