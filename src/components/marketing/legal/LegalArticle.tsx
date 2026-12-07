import type { ReactNode } from 'react'
import { useRouterState } from '@tanstack/react-router'
import type { Locale } from '#/i18n/locales'
import { sharedLookup } from '#/i18n/marketingBase'
import { type LegalDocumentView, legalLocalesOf } from '#/shared/legalTypes'
import { localeOfPath, paths } from '#/shared/marketingRoutes'
import { MarketingShell } from '../MarketingShell'
import { formatLegalDate, isoDate, LEGAL_PAGE_TEXTS } from './texts'

/**
 * A legal page (docs/12 §8.2): the stored, sanitized HTML of one published version, its effective date, contents list,
 * version history and the other documents. Mobile first (one column, ≥ 44 px links, lines ≤ 75 characters), plain
 * anchors and no client state, so it reads fine without JavaScript. The `/v/{n}` archive says it is not in force and
 * links to the current version.
 */
export function LegalArticle({ doc }: { doc: LegalDocumentView }) {
  const t = LEGAL_PAGE_TEXTS[doc.locale]
  const date = (seconds: number) => formatLegalDate(doc.locale, seconds)
  const link = 'inline-flex min-h-11 items-center text-text-2 hover:text-text hover:underline'
  const current = doc.versions[0]?.version
  // Every locale has a page for the document (its own text or the English one), so the switcher keeps it.
  const switcher = Object.fromEntries(legalLocalesOf(doc.kind).map((locale) => [locale, paths.legal(locale, doc.kind)]))
  return (
    <MarketingShell alternates={switcher} contentLocale={doc.contentLocale}>
      <article className="mx-auto flex max-w-[40rem] flex-col gap-8">
        <nav aria-label={sharedLookup(undefined, doc.locale)('shared.breadcrumb')} className="text-sm text-text-3">
          <ol className="flex flex-wrap items-center gap-x-1">
            <li>
              <a href={paths.page(doc.locale, 'landing')} className="-mx-1 inline-flex min-h-11 items-center px-1 hover:text-text hover:underline">
                {t.home}
              </a>
            </li>
            <li aria-hidden>/</li>
            <li>{t.legal}</li>
          </ol>
        </nav>

        <header className="-mt-6 flex flex-col gap-3">
          <h1 className="font-heading text-3xl tracking-heading text-balance text-text">{doc.title}</h1>
          <p className="text-sm text-text-3">
            {t.version(doc.version)}
            <span aria-hidden> · </span>
            {t.effective} <time dateTime={isoDate(doc.effectiveAt)}>{date(doc.effectiveAt)}</time>
          </p>
          {doc.contentLocale !== doc.locale && <Notice>{t.fallback}</Notice>}
          {doc.archived && (
            <Notice>
              {t.archived}{' '}
              <a href={paths.legal(doc.locale, doc.kind)} className="font-medium text-accent underline">
                {t.readCurrent}
              </a>
            </Notice>
          )}
        </header>

        {doc.toc.length > 2 && (
          <details className="rounded-lg border border-line bg-surface open:pb-2">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium text-text">{t.contents}</summary>
            <ol className="flex flex-col px-4">
              {doc.toc.map((item) => (
                <li key={item.id} className={item.depth === 3 ? 'pl-4' : ''}>
                  <a href={`#${item.id}`} className={`${link} py-1 text-md`}>
                    {item.text}
                  </a>
                </li>
              ))}
            </ol>
          </details>
        )}

        {/* Stored, sanitized HTML (server/cms/markdown.ts), rendered when the version was published. */}
        <div className="blog-prose" lang={doc.contentLocale} dangerouslySetInnerHTML={{ __html: doc.contentHtml }} />

        {doc.versions.length > 1 && (
          <section aria-labelledby="legal-versions" className="flex flex-col gap-3 border-t border-line pt-8">
            <h2 id="legal-versions" className="font-heading text-xl tracking-heading text-text">
              {t.versions}
            </h2>
            <ol className="flex flex-col divide-y divide-line">
              {doc.versions.map((entry) => {
                const here = entry.version === doc.version
                const href = entry.version === current ? paths.legal(doc.locale, doc.kind) : `${paths.legal(doc.locale, doc.kind)}/v/${entry.version}`
                return (
                  <li key={entry.version} className="flex flex-col gap-1 py-3">
                    <p className="flex flex-wrap items-baseline gap-x-2 text-md">
                      {here ? (
                        <span aria-current="page" className="inline-flex min-h-11 items-center font-medium text-text">
                          {t.version(entry.version)}
                        </span>
                      ) : (
                        <a href={href} className={`${link} font-medium`}>
                          {t.version(entry.version)}
                        </a>
                      )}
                      <span className="text-sm text-text-3">
                        {t.effective} <time dateTime={isoDate(entry.effectiveAt)}>{date(entry.effectiveAt)}</time>
                        {entry.version === current && ` · ${t.current}`}
                      </span>
                    </p>
                    {entry.changeSummary !== null && entry.changeSummary !== '' && <p className="text-sm text-text-2">{entry.changeSummary}</p>}
                  </li>
                )
              })}
            </ol>
          </section>
        )}

        {doc.documents.length > 1 && (
          <nav aria-labelledby="legal-documents" className="flex flex-col gap-2 border-t border-line pt-8">
            <h2 id="legal-documents" className="font-heading text-xl tracking-heading text-text">
              {t.otherDocuments}
            </h2>
            <ul className="flex flex-col">
              {doc.documents
                .filter((kind) => kind !== doc.kind)
                .map((kind) => (
                  <li key={kind}>
                    <a href={paths.legal(doc.locale, kind)} className={link}>
                      {t.names[kind]}
                    </a>
                  </li>
                ))}
            </ul>
          </nav>
        )}
      </article>
    </MarketingShell>
  )
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-line bg-surface px-4 py-3 text-md text-text-2">{children}</p>
}

/** 404 and 500 inside the marketing frame, in the URL's language. */
export function LegalMessage({ kind }: { kind: 'not-found' | 'error' }) {
  const locale: Locale = localeOfPath(useRouterState({ select: (state) => state.location.pathname }))
  const t = LEGAL_PAGE_TEXTS[locale]
  return (
    <MarketingShell>
      <div className="flex min-h-[50dvh] max-w-[40rem] flex-col justify-center gap-3">
        <h1 className="font-heading text-2xl tracking-heading text-text">{kind === 'not-found' ? t.notFoundTitle : t.errorTitle}</h1>
        <p className="text-lg text-text-2">{kind === 'not-found' ? t.notFoundBody : t.errorBody}</p>
        <p>
          <a href={paths.page(locale, 'landing')} className="-mx-1 inline-flex min-h-11 items-center px-1 font-medium text-accent hover:underline">
            {t.home}
          </a>
        </p>
      </div>
    </MarketingShell>
  )
}
