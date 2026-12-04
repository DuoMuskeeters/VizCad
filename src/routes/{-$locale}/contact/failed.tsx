import { createFileRoute } from '@tanstack/react-router'
import { ContactResultPage } from '#/components/marketing/contact/ContactPage'
import { contactTexts } from '#/components/marketing/contact/texts'
import { type ContactFailure, contactFailures } from '#/shared/contact'

const reasonOf = (value: unknown): ContactFailure => (contactFailures as ReadonlyArray<unknown>).includes(value) ? (value as ContactFailure) : 'unavailable'

/** Where a plain (no JS) contact form POST lands after a failure (`?reason=`). Not a marketing path: not cached, not indexed. */
export const Route = createFileRoute('/{-$locale}/contact/failed')({
  validateSearch: (search: Record<string, unknown>): { reason: ContactFailure } => ({ reason: reasonOf(search['reason']) }),
  headers: () => ({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' }),
  head: ({ params }) => ({ meta: [{ title: contactTexts(params.locale ?? 'en').failedTitle }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: () => <ContactResultPage locale={Route.useParams().locale ?? 'en'} failure={Route.useSearch().reason} />,
})
