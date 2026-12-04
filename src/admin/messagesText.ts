import type { Locale } from '#/i18n/locales'

/**
 * Texts of the contact messages screen (6d-2). Its own module, next to admin/text.ts, so the 6d texts work and this
 * screen do not edit the same lines. English default, Turkish for the admins; other locales fall back to English.
 */
const en = {
  nav: 'Messages',
  title: 'Contact messages',
  counts: (total: number, failed: number, pending: number) =>
    `${total} message${total === 1 ? '' : 's'} · ${failed} not delivered · ${pending} waiting for a retry`,
  failedNote: (n: number) =>
    `${n} message${n === 1 ? '' : 's'} could not be emailed after 5 tries. Read ${n === 1 ? 'it' : 'them'} here and answer by email.`,
  empty: 'No messages yet. Messages from the contact form appear here.',
  refresh: 'Refresh',
  newer: 'Newer',
  older: 'Older',
  page: (page: number, pages: number) => `Page ${page} of ${pages}`,
  company: 'Company',
  language: 'Language',
  delivered: 'Emailed',
  waiting: 'Waiting',
  failed: 'Not delivered',
  attempts: (n: number) => `${n} tr${n === 1 ? 'y' : 'ies'}`,
  reply: 'Reply',
  retention: 'Messages are deleted after 365 days.',
}

export type MessagesText = typeof en

const tr: MessagesText = {
  nav: 'Mesajlar',
  title: 'İletişim mesajları',
  counts: (total, failed, pending) => `${total} mesaj · ${failed} iletilemedi · ${pending} yeniden denenecek`,
  failedNote: (n) => `${n} mesaj 5 denemede e-postayla iletilemedi. Burada okuyup e-postayla yanıtla.`,
  empty: 'Henüz mesaj yok. İletişim formundan gelen mesajlar burada görünür.',
  refresh: 'Yenile',
  newer: 'Daha yeni',
  older: 'Daha eski',
  page: (page, pages) => `Sayfa ${page} / ${pages}`,
  company: 'Firma',
  language: 'Dil',
  delivered: 'İletildi',
  waiting: 'Bekliyor',
  failed: 'İletilemedi',
  attempts: (n) => `${n} deneme`,
  reply: 'Yanıtla',
  retention: 'Mesajlar 365 gün sonra silinir.',
}

const TEXTS: Partial<Record<Locale, MessagesText>> = { en, tr }

export const messagesText = (locale: Locale): MessagesText => TEXTS[locale] ?? en
