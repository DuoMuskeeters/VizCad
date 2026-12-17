import { createFileRoute } from '@tanstack/react-router'
import { ContactResultPage } from '#/components/marketing/contact/ContactPage'
import { reasonOf, resultHead, RESULT_HEADERS } from '#/components/marketing/contact/result'
import { cmsPageLoader } from '#/components/marketing/pageData'
import type { ContactFailure } from '#/shared/contact'

/** Where a plain (no JS) contact form POST lands after a failure (`?reason=`). Not a marketing path: not cached, not indexed. */
export const Route = createFileRoute('/{-$locale}/contact/failed')({
  validateSearch: (search: Record<string, unknown>): { reason: ContactFailure } => ({ reason: reasonOf(search['reason']) }),
  loader: ({ params }) => cmsPageLoader('contact', params.locale ?? 'en'),
  headers: () => RESULT_HEADERS,
  head: ({ loaderData }) => resultHead(loaderData, 'contact.failed.title', 'Message not sent'),
  component: function ContactFailedPage() {
    return <ContactResultPage locale={Route.useParams().locale ?? 'en'} result={Route.useLoaderData()} failure={Route.useSearch().reason} />
  },
})
