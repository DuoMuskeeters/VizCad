/**
 * Seed texts of the legal documents (docs/12 §8.2, K10): DRAFTS written from VizCad's real data flows (docs/09, 11,
 * D21), each starting with the DRAFT notice and carrying `[[TO DECIDE]]` / `[[KARAR]]` items, so none can be published
 * as is (cms/legal.ts `hasDraftMarker`). `createLegalDraft` starts the first version of a document from here; later
 * versions copy the previous published text. Server only (the admin chunk), never in a page.
 *
 * English and Turkish are written; the other locales start from the English text, to be translated in the editor.
 */
import type { Locale } from '#/i18n/locales'
import type { LegalKind } from '#/shared/legalTypes'
import cookiesEn from './cookies.en.md?raw'
import cookiesTr from './cookies.tr.md?raw'
import kvkkTr from './kvkk.tr.md?raw'
import privacyEn from './privacy.en.md?raw'
import privacyTr from './privacy.tr.md?raw'
import subprocessorsEn from './subprocessors.en.md?raw'
import subprocessorsTr from './subprocessors.tr.md?raw'
import termsEn from './terms.en.md?raw'
import termsTr from './terms.tr.md?raw'

/** Document titles per locale (the editor can change a version's title). */
export const LEGAL_TITLES: Readonly<Record<LegalKind, Readonly<Record<Locale, string>>>> = {
  terms: { en: 'Terms of Service', tr: 'Kullanım Şartları', de: 'Nutzungsbedingungen', es: 'Términos del servicio', fr: "Conditions d'utilisation" },
  privacy: { en: 'Privacy Policy', tr: 'Gizlilik Politikası', de: 'Datenschutzerklärung', es: 'Política de privacidad', fr: 'Politique de confidentialité' },
  cookies: { en: 'Cookie Policy', tr: 'Çerez Politikası', de: 'Cookie-Richtlinie', es: 'Política de cookies', fr: 'Politique relative aux cookies' },
  subprocessors: { en: 'Subprocessors', tr: 'Alt İşleyenler', de: 'Unterauftragsverarbeiter', es: 'Subencargados', fr: 'Sous-traitants ultérieurs' },
  kvkk: { en: 'KVKK Notice', tr: 'KVKK Aydınlatma Metni', de: 'KVKK-Hinweis', es: 'Aviso KVKK', fr: 'Avis KVKK' },
}

const SEEDS: Readonly<Record<LegalKind, Partial<Record<Locale, string>>>> = {
  terms: { en: termsEn, tr: termsTr },
  privacy: { en: privacyEn, tr: privacyTr },
  cookies: { en: cookiesEn, tr: cookiesTr },
  subprocessors: { en: subprocessorsEn, tr: subprocessorsTr },
  kvkk: { tr: kvkkTr },
}

/** The seed of a document's first version: its own locale's draft, else the English one (kvkk has only Turkish). */
export const seedDraft = (kind: LegalKind, locale: Locale): { readonly title: string; readonly contentMd: string } => ({
  title: LEGAL_TITLES[kind][locale],
  contentMd: SEEDS[kind][locale] ?? SEEDS[kind].en ?? '',
})
