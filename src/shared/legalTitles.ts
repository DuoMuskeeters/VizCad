/**
 * Names and one-line descriptions of the legal documents per locale (docs/12 §8.2). The page title comes from the
 * published version (the editor may change it); these are the defaults of a first version, the document list's labels
 * and the pages' meta descriptions. Plain constants: safe in any chunk.
 */
import type { Locale } from '#/i18n/locales'
import type { LegalKind } from './marketingRoutes'

export const LEGAL_TITLES: Readonly<Record<LegalKind, Readonly<Record<Locale, string>>>> = {
  terms: { en: 'Terms of Service', tr: 'Kullanım Şartları', de: 'Nutzungsbedingungen', es: 'Términos del servicio', fr: "Conditions d'utilisation" },
  privacy: { en: 'Privacy Policy', tr: 'Gizlilik Politikası', de: 'Datenschutzerklärung', es: 'Política de privacidad', fr: 'Politique de confidentialité' },
  cookies: { en: 'Cookie Policy', tr: 'Çerez Politikası', de: 'Cookie-Richtlinie', es: 'Política de cookies', fr: 'Politique relative aux cookies' },
  subprocessors: { en: 'Subprocessors', tr: 'Alt İşleyenler', de: 'Unterauftragsverarbeiter', es: 'Subencargados', fr: 'Sous-traitants ultérieurs' },
  kvkk: { en: 'KVKK Notice', tr: 'KVKK Aydınlatma Metni', de: 'KVKK-Hinweis', es: 'Aviso KVKK', fr: 'Avis KVKK' },
}

export const LEGAL_DESCRIPTIONS: Readonly<Record<LegalKind, Readonly<Record<Locale, string>>>> = {
  terms: {
    en: 'The terms for using VizCad: accounts, workspaces, your files, sharing links and acceptable use.',
    tr: "VizCad'i kullanma şartları: hesaplar, workspace'ler, dosyaların, paylaşım bağlantıları ve kabul edilebilir kullanım.",
    de: 'Die Bedingungen für die Nutzung von VizCad: Konten, Workspaces, Ihre Dateien, Freigabelinks und zulässige Nutzung.',
    es: 'Las condiciones de uso de VizCad: cuentas, espacios de trabajo, tus archivos, enlaces compartidos y uso aceptable.',
    fr: "Les conditions d'utilisation de VizCad : comptes, espaces de travail, vos fichiers, liens de partage et usage acceptable.",
  },
  privacy: {
    en: 'What personal data VizCad processes, why, for how long, who helps us and what your rights are.',
    tr: "VizCad'in hangi kişisel verileri, neden ve ne kadar süre işlediği, kimlerden yardım aldığı ve hakların.",
    de: 'Welche personenbezogenen Daten VizCad verarbeitet, warum, wie lange, wer uns hilft und welche Rechte Sie haben.',
    es: 'Qué datos personales trata VizCad, por qué, durante cuánto tiempo, quién nos ayuda y cuáles son tus derechos.',
    fr: 'Quelles données personnelles VizCad traite, pourquoi, combien de temps, qui nous aide et quels sont vos droits.',
  },
  cookies: {
    en: 'The only cookies VizCad uses are the ones it needs to work. No tracking, no cookie banner.',
    tr: 'VizCad yalnız çalışması için gereken çerezleri kullanır. İzleme yok, çerez bandı yok.',
    de: 'VizCad verwendet nur die Cookies, die es zum Funktionieren braucht. Kein Tracking, kein Cookie-Banner.',
    es: 'VizCad solo usa las cookies que necesita para funcionar. Sin seguimiento ni banner de cookies.',
    fr: 'VizCad n’utilise que les cookies nécessaires à son fonctionnement. Pas de suivi, pas de bandeau cookies.',
  },
  subprocessors: {
    en: 'The companies that process personal data for VizCad, what they do and where.',
    tr: 'VizCad adına kişisel veri işleyen şirketler, ne yaptıkları ve nerede oldukları.',
    de: 'Die Unternehmen, die für VizCad personenbezogene Daten verarbeiten, was sie tun und wo.',
    es: 'Las empresas que tratan datos personales para VizCad, qué hacen y dónde.',
    fr: 'Les sociétés qui traitent des données personnelles pour VizCad, ce qu’elles font et où.',
  },
  kvkk: {
    en: 'Information notice under Turkish law 6698 (KVKK), article 10.',
    tr: '6698 sayılı KVKK md. 10 kapsamında aydınlatma metni.',
    de: 'Informationshinweis nach dem türkischen Gesetz Nr. 6698 (KVKK), Art. 10.',
    es: 'Aviso informativo según la ley turca 6698 (KVKK), artículo 10.',
    fr: 'Notice d’information selon la loi turque 6698 (KVKK), article 10.',
  },
}
