import type { Locale } from '#/i18n/locales'
import type { LegalKind } from '#/shared/legalTypes'

/**
 * Frame texts of the legal pages (labels around the stored document text), in code for all five locales like the
 * blog's. Moving them into the CMS `legal` group is an open item (docs/12 "6e uygulama notları"). Page chunk only.
 */
export interface LegalTexts {
  readonly home: string
  readonly legal: string
  readonly effective: string
  readonly version: (n: number) => string
  readonly published: string
  readonly contents: string
  readonly versions: string
  readonly current: string
  readonly changes: string
  readonly otherDocuments: string
  readonly fallback: string
  readonly archived: string
  readonly readCurrent: string
  readonly notFoundTitle: string
  readonly notFoundBody: string
  readonly errorTitle: string
  readonly errorBody: string
  readonly names: Readonly<Record<LegalKind, string>>
}

const en: LegalTexts = {
  home: 'Home',
  legal: 'Legal',
  effective: 'Effective',
  version: (n) => `Version ${n}`,
  published: 'Published',
  contents: 'Contents',
  versions: 'Version history',
  current: 'current',
  changes: 'Changes',
  otherDocuments: 'Other documents',
  fallback: 'This document is not available in your language yet. The English version applies.',
  archived: 'This is an earlier version, kept for reference. It is no longer in force.',
  readCurrent: 'Read the current version',
  notFoundTitle: 'This document does not exist',
  notFoundBody: 'It may not be published yet, or the address is wrong.',
  errorTitle: 'Something broke',
  errorBody: 'We could not load this document. Try again in a moment.',
  names: { terms: 'Terms of Service', privacy: 'Privacy Policy', cookies: 'Cookie Policy', subprocessors: 'Subprocessors', kvkk: 'KVKK Notice' },
}

const tr: LegalTexts = {
  home: 'Ana sayfa',
  legal: 'Yasal',
  effective: 'Yürürlük',
  version: (n) => `Sürüm ${n}`,
  published: 'Yayın',
  contents: 'İçindekiler',
  versions: 'Sürüm geçmişi',
  current: 'yürürlükte',
  changes: 'Değişiklikler',
  otherDocuments: 'Diğer belgeler',
  fallback: 'Bu belge henüz Türkçe yayımlanmadı. İngilizce sürüm geçerlidir.',
  archived: 'Bu, başvuru için saklanan eski bir sürümdür ve artık yürürlükte değildir.',
  readCurrent: 'Yürürlükteki sürümü oku',
  notFoundTitle: 'Bu belge yok',
  notFoundBody: 'Henüz yayımlanmamış olabilir ya da adres yanlış.',
  errorTitle: 'Bir sorun çıktı',
  errorBody: 'Belge yüklenemedi. Biraz sonra yeniden deneyin.',
  names: { terms: 'Kullanım Şartları', privacy: 'Gizlilik Politikası', cookies: 'Çerez Politikası', subprocessors: 'Alt işleyenler', kvkk: 'KVKK Aydınlatma Metni' },
}

const de: LegalTexts = {
  home: 'Startseite',
  legal: 'Rechtliches',
  effective: 'Gültig ab',
  version: (n) => `Version ${n}`,
  published: 'Veröffentlicht',
  contents: 'Inhalt',
  versions: 'Versionsverlauf',
  current: 'aktuell',
  changes: 'Änderungen',
  otherDocuments: 'Weitere Dokumente',
  fallback: 'Dieses Dokument gibt es noch nicht auf Deutsch. Es gilt die englische Fassung.',
  archived: 'Dies ist eine frühere Fassung, aufbewahrt zur Information. Sie gilt nicht mehr.',
  readCurrent: 'Aktuelle Fassung lesen',
  notFoundTitle: 'Dieses Dokument gibt es nicht',
  notFoundBody: 'Es ist vielleicht noch nicht veröffentlicht, oder die Adresse ist falsch.',
  errorTitle: 'Etwas ist schiefgelaufen',
  errorBody: 'Das Dokument konnte nicht geladen werden. Versuchen Sie es gleich noch einmal.',
  names: { terms: 'Nutzungsbedingungen', privacy: 'Datenschutzerklärung', cookies: 'Cookie-Richtlinie', subprocessors: 'Unterauftragsverarbeiter', kvkk: 'KVKK-Hinweis' },
}

const es: LegalTexts = {
  home: 'Inicio',
  legal: 'Legal',
  effective: 'En vigor desde',
  version: (n) => `Versión ${n}`,
  published: 'Publicado',
  contents: 'Contenido',
  versions: 'Historial de versiones',
  current: 'vigente',
  changes: 'Cambios',
  otherDocuments: 'Otros documentos',
  fallback: 'Este documento aún no está disponible en español. Se aplica la versión en inglés.',
  archived: 'Esta es una versión anterior, conservada como referencia. Ya no está en vigor.',
  readCurrent: 'Leer la versión vigente',
  notFoundTitle: 'Este documento no existe',
  notFoundBody: 'Puede que aún no esté publicado o que la dirección sea incorrecta.',
  errorTitle: 'Algo ha fallado',
  errorBody: 'No pudimos cargar este documento. Inténtalo de nuevo en un momento.',
  names: { terms: 'Condiciones del servicio', privacy: 'Política de privacidad', cookies: 'Política de cookies', subprocessors: 'Subencargados', kvkk: 'Aviso KVKK' },
}

const fr: LegalTexts = {
  home: 'Accueil',
  legal: 'Mentions légales',
  effective: 'En vigueur le',
  version: (n) => `Version ${n}`,
  published: 'Publié',
  contents: 'Sommaire',
  versions: 'Historique des versions',
  current: 'en vigueur',
  changes: 'Modifications',
  otherDocuments: 'Autres documents',
  fallback: 'Ce document n’est pas encore disponible en français. La version anglaise s’applique.',
  archived: 'Ceci est une version antérieure, conservée pour référence. Elle n’est plus en vigueur.',
  readCurrent: 'Lire la version en vigueur',
  notFoundTitle: 'Ce document n’existe pas',
  notFoundBody: 'Il n’est peut-être pas encore publié, ou l’adresse est erronée.',
  errorTitle: 'Un problème est survenu',
  errorBody: 'Impossible de charger ce document. Réessayez dans un instant.',
  names: { terms: 'Conditions d’utilisation', privacy: 'Politique de confidentialité', cookies: 'Politique relative aux cookies', subprocessors: 'Sous-traitants', kvkk: 'Avis KVKK' },
}

export const LEGAL_PAGE_TEXTS: Readonly<Record<Locale, LegalTexts>> = { en, tr, de, es, fr }

const dateFormats = new Map<Locale, Intl.DateTimeFormat>()

/** Dates in UTC, so the server render and hydration agree whatever the visitor's zone. */
export const formatLegalDate = (locale: Locale, seconds: number): string => {
  const format = dateFormats.get(locale) ?? new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' })
  dateFormats.set(locale, format)
  return format.format(new Date(seconds * 1000))
}

export const isoDate = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10)
