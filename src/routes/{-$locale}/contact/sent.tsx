import { createFileRoute } from '@tanstack/react-router'
import { ContactResultPage } from '#/components/marketing/contact/ContactPage'
import { cmsPageLoader } from '#/components/marketing/pageData'
import { resultHead, RESULT_HEADERS } from '#/components/marketing/contact/result'

/** Where a plain (no JS) contact form POST lands after success. Not a marketing path: not cached, not indexed. */
export const Route = createFileRoute('/{-$locale}/contact/sent')({
  loader: ({ params }) => cmsPageLoader('contact', params.locale ?? 'en'),
  headers: () => RESULT_HEADERS,
  head: ({ loaderData }) => resultHead(loaderData, 'contact.sent.title', 'Message sent'),
  component: function ContactSentPage() {
    return <ContactResultPage locale={Route.useParams().locale ?? 'en'} result={Route.useLoaderData()} failure={null} />
  },
})
