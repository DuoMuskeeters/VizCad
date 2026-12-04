import { createFileRoute } from '@tanstack/react-router'
import { ContactResultPage } from '#/components/marketing/contact/ContactPage'
import { contactTexts } from '#/components/marketing/contact/texts'

/** Where a plain (no JS) contact form POST lands after success. Not a marketing path: not cached, not indexed. */
export const Route = createFileRoute('/{-$locale}/contact/sent')({
  headers: () => ({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' }),
  head: ({ params }) => ({ meta: [{ title: contactTexts(params.locale ?? 'en').sentTitle }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: () => <ContactResultPage locale={Route.useParams().locale ?? 'en'} failure={null} />,
})
