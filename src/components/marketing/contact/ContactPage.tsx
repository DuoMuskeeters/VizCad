import { CircleAlertIcon as CircleAlert, CircleCheckIcon as CircleCheck } from '#/components/staticIcons'
import { CmsPage } from '#/components/marketing/CmsPage'
import { MarketingShell } from '#/components/marketing/MarketingShell'
import type { Locale } from '#/i18n/locales'
import { resolveTexts } from '#/i18n/marketing'
import type { ContactFailure } from '#/shared/contact'
import { localizedPath, pagePaths } from '#/shared/marketingRoutes'
import type { PublicPage, PublicPageResult } from '#/shared/pageTypes'
import { ContactForm } from './ContactForm'
import { contactTexts, failureText } from './texts'

/**
 * `/contact` in every locale (docs/12 §8.1): mobile first, one column, the form under a short lead. Texts, SEO and
 * the live map come from the CMS (`getPublicPage('contact')`); a closed locale renders English (§6.2). The form posts
 * the URL's locale, so a plain POST lands on the result page of the same URL prefix.
 */
export function ContactPage({ page }: { readonly page: PublicPage }) {
  const texts = contactTexts(page.texts)
  return (
    <CmsPage page={page}>
      <div className="mx-auto grid w-full max-w-xl gap-8">
        <header className="grid gap-2">
          <h1 className="font-heading text-2xl tracking-heading">{texts.title}</h1>
          <p className="text-md text-text-2">{texts.lead}</p>
        </header>
        <ContactForm locale={page.locale} language={page.contentLocale} texts={texts} />
      </div>
    </CmsPage>
  )
}

/** The form's link back: the contact page in this locale when it is live there, else the English one (§6.2). */
const contactHref = (locale: Locale, live: ReadonlyArray<Locale>) => localizedPath(live.includes(locale) ? locale : 'en', pagePaths.contact)

/**
 * Where the plain form POST lands (no JS): `/contact/sent`, or `/contact/failed?reason=…`. Never cached, `noindex`.
 * A failure links back to the form; the browser's back button usually keeps what was typed. Texts are the CMS's when
 * the page data loads; otherwise the code texts of the URL's locale (the visitor still learns what happened).
 */
export function ContactResultPage({ locale, result, failure }: { readonly locale: Locale; readonly result: PublicPageResult; readonly failure: ContactFailure | null }) {
  const texts = contactTexts(result.ok ? result.data.texts : resolveTexts(['contact'], locale, []))
  const ok = failure === null
  const Icon = ok ? CircleCheck : CircleAlert
  const body = (
    <div className="mx-auto grid w-full max-w-xl gap-6">
      <div role={ok ? 'status' : 'alert'} className={ok ? 'flex gap-3 rounded-lg bg-surface px-4 py-4' : 'flex gap-3 rounded-lg border border-danger/30 bg-danger-soft px-4 py-4'}>
        <Icon aria-hidden className={ok ? 'mt-1 size-5 shrink-0 text-success' : 'mt-1 size-5 shrink-0 text-danger'} />
        <div className="min-w-0">
          <h1 className="font-heading text-xl font-semibold">{ok ? texts.sentTitle : texts.failedTitle}</h1>
          <p className="mt-1 text-md text-text-2">{ok ? texts.sent : failureText(texts, failure)}</p>
        </div>
      </div>
      <a
        href={ok ? localizedPath(locale, '/') : contactHref(locale, result.ok ? result.data.livePages.contact : ['en'])}
        className="inline-flex min-h-11 items-center justify-center rounded-md border border-line-strong px-5 text-md font-medium hover:bg-hover sm:justify-self-start"
      >
        {ok ? texts.home : texts.back}
      </a>
    </div>
  )
  return result.ok ? <CmsPage page={result.data}>{body}</CmsPage> : <MarketingShell>{body}</MarketingShell>
}
