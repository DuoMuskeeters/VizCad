import type { Locale } from '#/i18n/locales'
import type { LegalKind } from '#/shared/legalTypes'

/**
 * Texts of the Legal screen (6e). Its own module next to admin/text.ts, like messagesText.ts. English default, Turkish
 * for the admins; other locales fall back to English.
 */
const en = {
  nav: 'Legal',
  title: 'Legal documents',
  subtitle: 'Versioned texts at /legal/…. A published version never changes; a change is a new version.',
  kinds: { terms: 'Terms of Service', privacy: 'Privacy Policy', cookies: 'Cookie Policy', subprocessors: 'Subprocessors', kvkk: 'KVKK notice (Turkish only)' } satisfies Record<LegalKind, string>,
  notPublished: 'Not published',
  current: (version: number, date: string) => `v${version} in force since ${date}`,
  draft: (version: number) => `Draft v${version}`,
  newVersion: 'New version',
  firstVersion: 'Start draft',
  editDraft: 'Edit draft',
  view: 'View',
  controllerMissing: 'The data controller is not set. Privacy and KVKK cannot be published until it is filled in Settings.',
  toSettings: 'Open Settings',
  reviewNote:
    'The starting texts are DRAFTS. Each needs the owner’s and a lawyer’s review before it is published: decide every [[TO DECIDE]] item, then remove the DRAFT notice.',
  back: 'Legal documents',
  editorTitle: (kind: string, locale: string, version: number) => `${kind} · ${locale} · v${version}`,
  docTitle: 'Title',
  effectiveAt: 'Effective date',
  effectiveHint: 'The date the version applies from (UTC). Not before the previous version’s.',
  changeSummary: 'What changed',
  changeHint: 'Shown in the version history. Optional for the first version.',
  content: 'Text (Markdown)',
  save: 'Save draft',
  saved: 'Draft saved.',
  preview: 'Preview',
  edit: 'Edit',
  previewNote: 'As the public page will show it. Controller placeholders are filled from Settings.',
  previewUnfilled: 'The data controller is not set: its placeholders stay as they are.',
  discard: 'Discard draft',
  discardConfirm: 'Discard this draft? Its text is deleted. Published versions stay.',
  discarded: 'Draft discarded.',
  publish: 'Publish version',
  publishTitle: (version: number) => `Publish version ${version}?`,
  publishConfirm:
    'This cannot be undone: the version becomes the text in force at its effective date and can never be edited or deleted. Publish only a text the owner and a lawyer approved.',
  published: (version: number) => `Version ${version} published.`,
  purgeLeft: (n: number) => `${n} cached page(s) will be refreshed by the queue shortly.`,
  blockedMarker: 'Remove the DRAFT notice and every [[TO DECIDE]] / [[KARAR]] item first (after legal review).',
  blockedController: 'Set the data controller in Settings first.',
  blockedDirty: 'Save the draft first.',
  cancel: 'Cancel',
  confirm: 'Publish',
  confirmDiscard: 'Discard',
  missingDraft: 'This draft does not exist any more. It may have been published or discarded.',
  errors: {
    immutable: 'This version is already published and cannot change. Start a new version.',
    unavailable: 'This document or draft does not exist.',
    effectiveAt: 'The effective date is before the previous version’s.',
  },
}

export type LegalText = typeof en

const tr: LegalText = {
  nav: 'Yasal',
  title: 'Yasal belgeler',
  subtitle: '/legal/… adresindeki sürümlü metinler. Yayınlanan sürüm değişmez; her değişiklik yeni bir sürümdür.',
  kinds: { terms: 'Kullanım Şartları', privacy: 'Gizlilik Politikası', cookies: 'Çerez Politikası', subprocessors: 'Alt işleyenler', kvkk: 'KVKK aydınlatma metni (yalnız Türkçe)' },
  notPublished: 'Yayınlanmadı',
  current: (version, date) => `v${version}, ${date} tarihinden beri yürürlükte`,
  draft: (version) => `Taslak v${version}`,
  newVersion: 'Yeni sürüm',
  firstVersion: 'Taslak başlat',
  editDraft: 'Taslağı düzenle',
  view: 'Görüntüle',
  controllerMissing: 'Veri sorumlusu tanımlı değil. Ayarlar’da doldurulana kadar Gizlilik ve KVKK yayınlanamaz.',
  toSettings: 'Ayarlar’ı aç',
  reviewNote:
    'Başlangıç metinleri TASLAKTIR. Her biri yayından önce sahibin ve bir avukatın onayını ister: her [[KARAR]] maddesini karara bağla, sonra TASLAK notunu kaldır.',
  back: 'Yasal belgeler',
  editorTitle: (kind, locale, version) => `${kind} · ${locale} · v${version}`,
  docTitle: 'Başlık',
  effectiveAt: 'Yürürlük tarihi',
  effectiveHint: 'Sürümün geçerli olduğu tarih (UTC). Önceki sürümünkinden önce olamaz.',
  changeSummary: 'Ne değişti',
  changeHint: 'Sürüm geçmişinde görünür. İlk sürümde isteğe bağlı.',
  content: 'Metin (Markdown)',
  save: 'Taslağı kaydet',
  saved: 'Taslak kaydedildi.',
  preview: 'Önizleme',
  edit: 'Düzenle',
  previewNote: 'Genel sayfada görüneceği gibi. Veri sorumlusu alanları Ayarlar’dan doldurulur.',
  previewUnfilled: 'Veri sorumlusu tanımlı değil: alanları olduğu gibi kalır.',
  discard: 'Taslağı sil',
  discardConfirm: 'Bu taslak silinsin mi? Metni silinir. Yayınlanmış sürümler kalır.',
  discarded: 'Taslak silindi.',
  publish: 'Sürümü yayınla',
  publishTitle: (version) => `Sürüm ${version} yayınlansın mı?`,
  publishConfirm:
    'Geri alınamaz: sürüm, yürürlük tarihinden itibaren geçerli metin olur ve bir daha düzenlenemez ya da silinemez. Yalnız sahibin ve avukatın onayladığı metni yayınla.',
  published: (version) => `Sürüm ${version} yayınlandı.`,
  purgeLeft: (n) => `${n} önbellek sayfası birazdan kuyruktan yenilenecek.`,
  blockedMarker: 'Önce TASLAK notunu ve her [[KARAR]] / [[TO DECIDE]] maddesini kaldır (hukuki incelemeden sonra).',
  blockedController: 'Önce Ayarlar’da veri sorumlusunu tanımla.',
  blockedDirty: 'Önce taslağı kaydet.',
  cancel: 'Vazgeç',
  confirm: 'Yayınla',
  confirmDiscard: 'Sil',
  missingDraft: 'Bu taslak artık yok. Yayınlanmış ya da silinmiş olabilir.',
  errors: {
    immutable: 'Bu sürüm zaten yayınlandı ve değişemez. Yeni bir sürüm başlat.',
    unavailable: 'Bu belge ya da taslak yok.',
    effectiveAt: 'Yürürlük tarihi önceki sürümünkinden önce.',
  },
}

const TEXTS: Partial<Record<Locale, LegalText>> = { en, tr }

export const legalText = (locale: Locale): LegalText => TEXTS[locale] ?? en
