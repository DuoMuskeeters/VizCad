import { CircleAlert, CircleCheck } from 'lucide-react'
import { MarketingShell } from '#/components/marketing/MarketingShell'
import type { Locale } from '#/i18n/locales'
import type { ContactFailure } from '#/shared/contact'
import { localizedPath, paths } from '#/shared/marketingRoutes'
import { ContactForm } from './ContactForm'
import { contactTexts, failureText } from './texts'

/** `/contact` in every locale (docs/12 §8.1): mobile first, one column, the form under a short lead. */
export function ContactPage({ locale }: { readonly locale: Locale }) {
  const texts = contactTexts(locale)
  return (
    <MarketingShell>
      <div className="mx-auto grid w-full max-w-xl gap-8">
        <header className="grid gap-2">
          <h1 className="font-heading text-2xl tracking-heading">{texts.title}</h1>
          <p className="text-md text-text-2">{texts.lead}</p>
        </header>
        <ContactForm locale={locale} texts={texts} />
      </div>
    </MarketingShell>
  )
}

/**
 * Where the plain form POST lands (no JS): `/contact/sent`, or `/contact/failed?reason=…`. Never cached, `noindex`.
 * A failure links back to the form; the browser's back button usually keeps what was typed.
 */
export function ContactResultPage({ locale, failure }: { readonly locale: Locale; readonly failure: ContactFailure | null }) {
  const texts = contactTexts(locale)
  const ok = failure === null
  const Icon = ok ? CircleCheck : CircleAlert
  return (
    <MarketingShell>
      <div className="mx-auto grid w-full max-w-xl gap-6">
        <div role={ok ? 'status' : 'alert'} className={ok ? 'flex gap-3 rounded-lg bg-surface px-4 py-4' : 'flex gap-3 rounded-lg border border-danger/30 bg-danger-soft px-4 py-4'}>
          <Icon aria-hidden className={ok ? 'mt-1 size-5 shrink-0 text-success' : 'mt-1 size-5 shrink-0 text-danger'} />
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-semibold">{ok ? texts.sentTitle : texts.failedTitle}</h1>
            <p className="mt-1 text-md text-text-2">{ok ? texts.sent : failureText(texts, failure)}</p>
          </div>
        </div>
        <a
          href={ok ? localizedPath(locale, '/') : paths.page(locale, 'contact')}
          className="inline-flex min-h-11 items-center justify-center rounded-md border border-line-strong px-5 text-md font-medium hover:bg-hover sm:justify-self-start"
        >
          {ok ? texts.home : texts.back}
        </a>
      </div>
    </MarketingShell>
  )
}
