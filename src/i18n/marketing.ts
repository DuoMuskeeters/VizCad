/**
 * Site texts the CMS can change (docs/12 §5, D3, K4): the public pages' texts only, never in-app texts. Every key is
 * declared here with its English default, its page group, its length limit and (optionally) translations in code. A
 * key name is a type, so a typo is a compile error. Admins override a key per locale in D1 (`site_texts`); a page reads
 * it with `resolveText` (D1 locale → code locale → D1 `en` → code `en`).
 *
 * Plain TypeScript: no Effect, no React. The marketing pages, the admin screens and the server programs import it.
 * Texts are plain text: no HTML, no markdown. A link is a component in code; the text only gives its label.
 */
import type { Locale } from './locales'
import { formatText } from './marketingBase'

import { sharedTexts, type TextDef, type TextGroup } from './marketingBase'

export { faqItems, type FaqItem, formatText, textGroups, type TextDef, type TextGroup } from './marketingBase'

export const LLMS_SUMMARY_EN =
  'VizCad is a web app for teams to upload, view, share and comment on 3D CAD files (STEP, IGES, STL and more) in the browser, with workspaces, roles and share links.'

export const marketingTexts = {
  // Top bar and footer (marketingBase.ts, so the page frame never loads this registry).
  ...sharedTexts,

  // Landing placeholder (6f builds the real landing; only what the product does today, 03 §6).
  'landing.meta.title': { group: 'landing', max: 70, en: 'VizCad · CAD file viewer and sharing for teams', tr: 'VizCad · Ekipler için CAD dosyası görüntüleme ve paylaşma' },
  'landing.meta.description': {
    group: 'landing',
    max: 170,
    en: 'Open, share and review 3D CAD files in the browser, with comments and access control for your team.',
    tr: '3B CAD dosyalarını tarayıcıda aç, paylaş ve incele; ekibin için yorumlar ve erişim denetimiyle.',
  },
  'landing.hero.title': { group: 'landing', max: 90, en: 'Open, share and review 3D CAD files in the browser', tr: '3B CAD dosyalarını tarayıcıda aç, paylaş ve incele' },
  'landing.hero.lead': {
    group: 'landing',
    max: 240,
    en: 'Upload STEP, IGES, STL and more, work on them with your team, and send a link to suppliers and customers. Nothing to install.',
    tr: 'STEP, IGES, STL ve diğer dosyaları yükle, ekibinle üzerinde çalış, tedarikçine ve müşterine bir bağlantı gönder. Kurulacak bir şey yok.',
  },
  // `/llms.txt` is English only (§6.6): the other locales are never read.
  'landing.llms.summary': { group: 'landing', max: 500, required: false, en: LLMS_SUMMARY_EN },

  // Pricing skeleton (§8.1): the free plan's real limits from Entitlements, no price table (Q10), no "soon" (03 §6).
  'pricing.meta.title': { group: 'pricing', max: 70, en: 'Pricing · VizCad', tr: 'Fiyatlandırma · VizCad' },
  'pricing.meta.description': {
    group: 'pricing',
    max: 170,
    en: 'What every VizCad workspace includes today: storage, file size, team members and guests.',
    tr: 'Her VizCad çalışma alanının bugün içerdikleri: depolama, dosya boyutu, ekip üyeleri ve misafirler.',
  },
  'pricing.title': { group: 'pricing', max: 60, en: 'Pricing', tr: 'Fiyatlandırma' },
  'pricing.lead': { group: 'pricing', max: 240, en: 'Every workspace starts on the free plan. These are its limits.', tr: 'Her çalışma alanı ücretsiz planla başlar. Sınırları bunlar.' },
  'pricing.free.name': { group: 'pricing', max: 40, en: 'Free', tr: 'Ücretsiz' },
  'pricing.free.storage': { group: 'pricing', max: 120, en: '{storage} of storage per workspace', tr: 'Çalışma alanı başına {storage} depolama' },
  'pricing.free.fileSize': { group: 'pricing', max: 120, en: 'Files up to {size} each', tr: 'Dosya başına en çok {size}' },
  'pricing.free.seats': { group: 'pricing', max: 120, en: 'Up to {count} team members per workspace', tr: 'Çalışma alanı başına en çok {count} ekip üyesi' },
  'pricing.free.guests': { group: 'pricing', max: 120, en: 'Up to {count} guests, who never take a seat', tr: 'En çok {count} misafir; misafirler koltuk tutmaz' },
  'pricing.free.trash': { group: 'pricing', max: 120, en: 'Deleted files stay in the trash for {days} days', tr: 'Silinen dosyalar {days} gün çöp kutusunda kalır' },
  'pricing.free.cta': { group: 'pricing', max: 30, en: 'Start free', tr: 'Ücretsiz başla' },
  'pricing.contact.title': { group: 'pricing', max: 60, en: 'Need more?', tr: 'Daha fazlası mı lazım?' },
  'pricing.contact.body': { group: 'pricing', max: 240, en: 'Tell us about your team and what you need. We answer within two business days.', tr: 'Ekibini ve neye ihtiyacın olduğunu anlat. İki iş günü içinde dönüyoruz.' },
  'pricing.contact.cta': { group: 'pricing', max: 30, en: 'Contact us', tr: 'Bize yaz' },

  // FAQ (§5.1): `faq.{id}.q` and `faq.{id}.a` per item; an empty question hides the item in that locale.
  'faq.meta.title': { group: 'faq', max: 70, en: 'Frequently asked questions · VizCad', tr: 'Sık sorulan sorular · VizCad' },
  'faq.meta.description': {
    group: 'faq',
    max: 170,
    en: 'Answers about file formats, sharing, guests, downloads and the free plan.',
    tr: 'Dosya biçimleri, paylaşım, misafirler, indirme ve ücretsiz plan hakkında cevaplar.',
  },
  'faq.title': { group: 'faq', max: 60, en: 'Frequently asked questions', tr: 'Sık sorulan sorular' },
  'faq.what.q': { group: 'faq', max: 150, hideable: true, en: 'What is VizCad?', tr: 'VizCad nedir?' },
  'faq.what.a': {
    group: 'faq',
    max: 600,
    hideable: true,
    en: 'VizCad is a web app where teams upload, view, share and comment on 3D CAD files. Everything runs in the browser.',
    tr: 'VizCad, ekiplerin 3B CAD dosyalarını yükleyip görüntülediği, paylaştığı ve yorumladığı bir web uygulamasıdır. Her şey tarayıcıda çalışır.',
  },
  'faq.formats.q': { group: 'faq', max: 150, hideable: true, en: 'Which file formats can I open?', tr: 'Hangi dosya biçimlerini açabilirim?' },
  'faq.formats.a': {
    group: 'faq',
    max: 600,
    hideable: true,
    en: 'STEP (.step, .stp), IGES (.iges, .igs), STL, OBJ, PLY and 3MF.',
    tr: 'STEP (.step, .stp), IGES (.iges, .igs), STL, OBJ, PLY ve 3MF.',
  },
  'faq.install.q': { group: 'faq', max: 150, hideable: true, en: 'Do I need to install anything?', tr: 'Bir şey kurmam gerekiyor mu?' },
  'faq.install.a': {
    group: 'faq',
    max: 600,
    hideable: true,
    en: 'No. VizCad runs in a current browser. Large assemblies are easiest to work with on a computer.',
    tr: 'Hayır. VizCad güncel bir tarayıcıda çalışır. Büyük montajlarla bilgisayarda çalışmak en kolayıdır.',
  },
  'faq.share.q': { group: 'faq', max: 150, hideable: true, en: 'How do I share a file with someone outside my team?', tr: 'Bir dosyayı ekibim dışındaki biriyle nasıl paylaşırım?' },
  'faq.share.a': {
    group: 'faq',
    max: 600,
    hideable: true,
    en: 'Create a share link and choose whether it allows viewing only or downloading too. A link can have an expiry date and a password, and you can turn it off at any time.',
    tr: 'Bir paylaşım bağlantısı oluştur ve yalnız görüntülemeye mi yoksa indirmeye de mi izin verdiğini seç. Bağlantıya son kullanma tarihi ve parola koyabilir, istediğin zaman kapatabilirsin.',
  },
  'faq.guests.q': { group: 'faq', max: 150, hideable: true, en: 'Do guests take a seat?', tr: 'Misafirler koltuk tutar mı?' },
  'faq.guests.a': {
    group: 'faq',
    max: 600,
    hideable: true,
    en: 'No. Guests, such as suppliers and customers, see only the projects and files shared with them and never count as team members.',
    tr: 'Hayır. Tedarikçi ve müşteri gibi misafirler yalnız kendileriyle paylaşılan projeleri ve dosyaları görür, ekip üyesi sayılmaz.',
  },
  'faq.download.q': { group: 'faq', max: 150, hideable: true, en: 'Can I download the original file?', tr: 'Orijinal dosyayı indirebilir miyim?' },
  'faq.download.a': {
    group: 'faq',
    max: 600,
    hideable: true,
    en: 'Yes, when your access allows downloads. The original file is always kept as uploaded.',
    tr: 'Evet, erişimin indirmeye izin veriyorsa. Orijinal dosya her zaman yüklendiği gibi saklanır.',
  },
  'faq.plan.q': { group: 'faq', max: 150, hideable: true, en: 'What does the free plan include?', tr: 'Ücretsiz plan neleri içeriyor?' },
  'faq.plan.a': {
    group: 'faq',
    max: 600,
    hideable: true,
    en: 'Every workspace starts on the free plan. The pricing page lists its storage, file size and team limits.',
    tr: 'Her çalışma alanı ücretsiz planla başlar. Depolama, dosya boyutu ve ekip sınırları fiyatlandırma sayfasında.',
  },

  // Contact page (§8.1, 03 §2.18). All five locales in code; `{max}` is the field's limit (shared/contact.ts).
  'contact.meta.title': {
    group: 'contact',
    max: 70,
    en: 'Contact · VizCad',
    tr: 'İletişim · VizCad',
    de: 'Kontakt · VizCad',
    es: 'Contacto · VizCad',
    fr: 'Contact · VizCad',
  },
  'contact.meta.description': {
    group: 'contact',
    max: 170,
    en: 'Questions about VizCad, a demo for your team or a partnership? Send us a message and we reply within 2 business days.',
    tr: 'VizCad hakkında sorular, ekibin için demo ya da iş birliği mi? Mesaj gönder, 2 iş günü içinde dönüyoruz.',
    de: 'Fragen zu VizCad, eine Demo für Ihr Team oder eine Partnerschaft? Schreiben Sie uns, wir antworten innerhalb von 2 Werktagen.',
    es: '¿Preguntas sobre VizCad, una demo para tu equipo o una colaboración? Escríbenos y respondemos en 2 días hábiles.',
    fr: 'Des questions sur VizCad, une démo pour votre équipe ou un partenariat ? Écrivez-nous, nous répondons sous 2 jours ouvrés.',
  },
  'contact.title': {
    group: 'contact',
    max: 60,
    en: 'Contact us',
    tr: 'Bize yaz',
    de: 'Kontakt',
    es: 'Contacto',
    fr: 'Contact',
  },
  'contact.lead': {
    group: 'contact',
    max: 240,
    en: 'Questions about VizCad, a demo for your team or a partnership: write to us.',
    tr: 'VizCad hakkında sorular, ekibin için demo ya da iş birliği: bize yaz.',
    de: 'Fragen zu VizCad, eine Demo für Ihr Team oder eine Partnerschaft: Schreiben Sie uns.',
    es: 'Preguntas sobre VizCad, una demo para tu equipo o una colaboración: escríbenos.',
    fr: 'Des questions sur VizCad, une démo pour votre équipe ou un partenariat : écrivez-nous.',
  },
  'contact.field.name': {
    group: 'contact',
    max: 40,
    en: 'Name',
    tr: 'Ad soyad',
    de: 'Name',
    es: 'Nombre',
    fr: 'Nom',
  },
  'contact.field.email': {
    group: 'contact',
    max: 40,
    en: 'Email',
    tr: 'E-posta',
    de: 'E-Mail',
    es: 'Correo electrónico',
    fr: 'E-mail',
  },
  'contact.field.company': {
    group: 'contact',
    max: 40,
    en: 'Company',
    tr: 'Firma',
    de: 'Unternehmen',
    es: 'Empresa',
    fr: 'Entreprise',
  },
  'contact.field.optional': {
    group: 'contact',
    max: 30,
    en: 'optional',
    tr: 'isteğe bağlı',
    de: 'optional',
    es: 'opcional',
    fr: 'facultatif',
  },
  'contact.field.message': {
    group: 'contact',
    max: 40,
    en: 'Message',
    tr: 'Mesaj',
    de: 'Nachricht',
    es: 'Mensaje',
    fr: 'Message',
  },
  'contact.submit': {
    group: 'contact',
    max: 40,
    en: 'Send message',
    tr: 'Mesajı gönder',
    de: 'Nachricht senden',
    es: 'Enviar mensaje',
    fr: 'Envoyer le message',
  },
  'contact.sending': {
    group: 'contact',
    max: 40,
    en: 'Sending…',
    tr: 'Gönderiliyor…',
    de: 'Wird gesendet…',
    es: 'Enviando…',
    fr: 'Envoi…',
  },
  'contact.privacy': {
    group: 'contact',
    max: 240,
    en: 'We use these details only to answer you. Messages are deleted after 365 days.',
    tr: 'Bu bilgileri yalnız sana dönmek için kullanırız. Mesajlar 365 gün sonra silinir.',
    de: 'Wir nutzen diese Angaben nur, um Ihnen zu antworten. Nachrichten werden nach 365 Tagen gelöscht.',
    es: 'Usamos estos datos solo para responderte. Los mensajes se eliminan a los 365 días.',
    fr: 'Nous utilisons ces informations uniquement pour vous répondre. Les messages sont supprimés après 365 jours.',
  },
  'contact.noScript': {
    group: 'contact',
    max: 240,
    en: 'This form runs a short security check that needs JavaScript. Turn JavaScript on to send it.',
    tr: 'Bu form JavaScript gerektiren kısa bir güvenlik denetimi yapar. Göndermek için JavaScript’i aç.',
    de: 'Dieses Formular führt eine kurze Sicherheitsprüfung aus, die JavaScript benötigt. Aktivieren Sie JavaScript, um es zu senden.',
    es: 'Este formulario hace una breve comprobación de seguridad que necesita JavaScript. Activa JavaScript para enviarlo.',
    fr: 'Ce formulaire effectue une courte vérification de sécurité qui nécessite JavaScript. Activez JavaScript pour l’envoyer.',
  },
  'contact.error.nameRequired': {
    group: 'contact',
    max: 120,
    en: 'Enter your name.',
    tr: 'Adını yaz.',
    de: 'Geben Sie Ihren Namen ein.',
    es: 'Escribe tu nombre.',
    fr: 'Saisissez votre nom.',
  },
  'contact.error.nameTooLong': {
    group: 'contact',
    max: 120,
    en: 'Name can be at most {max} characters.',
    tr: 'Ad en çok {max} karakter olabilir.',
    de: 'Der Name darf höchstens {max} Zeichen lang sein.',
    es: 'El nombre puede tener como máximo {max} caracteres.',
    fr: 'Le nom peut contenir au plus {max} caractères.',
  },
  'contact.error.nameInvalid': {
    group: 'contact',
    max: 120,
    en: 'Name must be a single line.',
    tr: 'Ad tek satır olmalı.',
    de: 'Der Name muss einzeilig sein.',
    es: 'El nombre debe ocupar una sola línea.',
    fr: 'Le nom doit tenir sur une seule ligne.',
  },
  'contact.error.emailRequired': {
    group: 'contact',
    max: 120,
    en: 'Enter your email address.',
    tr: 'E-posta adresini yaz.',
    de: 'Geben Sie Ihre E-Mail-Adresse ein.',
    es: 'Escribe tu correo electrónico.',
    fr: 'Saisissez votre adresse e-mail.',
  },
  'contact.error.emailInvalid': {
    group: 'contact',
    max: 120,
    en: 'Enter a valid email address, like name@company.com.',
    tr: 'Geçerli bir e-posta adresi yaz, örneğin ad@firma.com.',
    de: 'Geben Sie eine gültige E-Mail-Adresse ein, z. B. name@firma.de.',
    es: 'Escribe un correo válido, por ejemplo nombre@empresa.com.',
    fr: 'Saisissez une adresse e-mail valide, par exemple nom@entreprise.fr.',
  },
  'contact.error.companyTooLong': {
    group: 'contact',
    max: 120,
    en: 'Company can be at most {max} characters.',
    tr: 'Firma en çok {max} karakter olabilir.',
    de: 'Das Unternehmen darf höchstens {max} Zeichen lang sein.',
    es: 'La empresa puede tener como máximo {max} caracteres.',
    fr: 'L’entreprise peut contenir au plus {max} caractères.',
  },
  'contact.error.companyInvalid': {
    group: 'contact',
    max: 120,
    en: 'Company must be a single line.',
    tr: 'Firma tek satır olmalı.',
    de: 'Das Unternehmen muss einzeilig sein.',
    es: 'La empresa debe ocupar una sola línea.',
    fr: 'L’entreprise doit tenir sur une seule ligne.',
  },
  'contact.error.messageRequired': {
    group: 'contact',
    max: 120,
    en: 'Write your message.',
    tr: 'Mesajını yaz.',
    de: 'Schreiben Sie Ihre Nachricht.',
    es: 'Escribe tu mensaje.',
    fr: 'Écrivez votre message.',
  },
  'contact.error.messageTooLong': {
    group: 'contact',
    max: 120,
    en: 'Message can be at most {max} characters.',
    tr: 'Mesaj en çok {max} karakter olabilir.',
    de: 'Die Nachricht darf höchstens {max} Zeichen lang sein.',
    es: 'El mensaje puede tener como máximo {max} caracteres.',
    fr: 'Le message peut contenir au plus {max} caractères.',
  },
  'contact.fail.invalid': {
    group: 'contact',
    max: 200,
    en: 'Some fields are not valid. Check them and send again.',
    tr: 'Bazı alanlar geçersiz. Kontrol edip yeniden gönder.',
    de: 'Einige Felder sind ungültig. Prüfen Sie sie und senden Sie erneut.',
    es: 'Algunos campos no son válidos. Revísalos y envía de nuevo.',
    fr: 'Certains champs ne sont pas valides. Vérifiez-les et renvoyez.',
  },
  'contact.fail.captcha': {
    group: 'contact',
    max: 200,
    en: 'We could not complete the security check. Refresh the page and try again.',
    tr: 'Güvenlik denetimi tamamlanamadı. Sayfayı yenileyip yeniden dene.',
    de: 'Die Sicherheitsprüfung konnte nicht abgeschlossen werden. Laden Sie die Seite neu und versuchen Sie es erneut.',
    es: 'No pudimos completar la comprobación de seguridad. Recarga la página e inténtalo de nuevo.',
    fr: 'La vérification de sécurité n’a pas abouti. Actualisez la page et réessayez.',
  },
  'contact.fail.rate': {
    group: 'contact',
    max: 200,
    en: 'Too many messages from your connection. Try again in an hour.',
    tr: 'Bağlantından çok fazla mesaj geldi. Bir saat sonra yeniden dene.',
    de: 'Zu viele Nachrichten von Ihrer Verbindung. Versuchen Sie es in einer Stunde erneut.',
    es: 'Demasiados mensajes desde tu conexión. Inténtalo de nuevo en una hora.',
    fr: 'Trop de messages depuis votre connexion. Réessayez dans une heure.',
  },
  'contact.fail.unavailable': {
    group: 'contact',
    max: 200,
    en: 'Your message could not be sent right now. Try again a little later.',
    tr: 'Mesajın şu an gönderilemedi. Biraz sonra yeniden dene.',
    de: 'Ihre Nachricht konnte gerade nicht gesendet werden. Versuchen Sie es etwas später erneut.',
    es: 'No se pudo enviar tu mensaje ahora. Inténtalo de nuevo un poco más tarde.',
    fr: 'Votre message n’a pas pu être envoyé pour le moment. Réessayez un peu plus tard.',
  },
  'contact.sent.title': {
    group: 'contact',
    max: 60,
    en: 'Message sent',
    tr: 'Mesaj gönderildi',
    de: 'Nachricht gesendet',
    es: 'Mensaje enviado',
    fr: 'Message envoyé',
  },
  'contact.sent.body': {
    group: 'contact',
    max: 200,
    en: 'Your message reached us. We reply within 2 business days.',
    tr: 'Mesajın ulaştı. 2 iş günü içinde dönüyoruz.',
    de: 'Ihre Nachricht ist bei uns angekommen. Wir antworten innerhalb von 2 Werktagen.',
    es: 'Tu mensaje nos ha llegado. Respondemos en 2 días hábiles.',
    fr: 'Votre message nous est bien parvenu. Nous répondons sous 2 jours ouvrés.',
  },
  'contact.failed.title': {
    group: 'contact',
    max: 60,
    en: 'Message not sent',
    tr: 'Mesaj gönderilemedi',
    de: 'Nachricht nicht gesendet',
    es: 'Mensaje no enviado',
    fr: 'Message non envoyé',
  },
  'contact.back': {
    group: 'contact',
    max: 40,
    en: 'Back to the form',
    tr: 'Forma dön',
    de: 'Zurück zum Formular',
    es: 'Volver al formulario',
    fr: 'Retour au formulaire',
  },
  'contact.home': {
    group: 'contact',
    max: 40,
    en: 'Home',
    tr: 'Ana sayfa',
    de: 'Startseite',
    es: 'Inicio',
    fr: 'Accueil',
  },
} as const satisfies Record<string, TextDef>

export type MarketingKey = keyof typeof marketingTexts
export type MarketingTexts = Readonly<Partial<Record<MarketingKey, string>>>

const registry: Readonly<Record<string, TextDef>> = marketingTexts
export const isMarketingKey = (key: string): key is MarketingKey => Object.hasOwn(registry, key)
export const marketingKeys: ReadonlyArray<MarketingKey> = Object.keys(marketingTexts).filter(isMarketingKey)

export const textDef = (key: MarketingKey): TextDef => marketingTexts[key]

export const keysOfGroup = (group: TextGroup): ReadonlyArray<MarketingKey> => marketingKeys.filter((key) => textDef(key).group === group)

export const isRequired = (key: MarketingKey) => textDef(key).required !== false

/** The parameters (`{count}`) a text uses, sorted and unique. */
export const placeholdersOf = (text: string): ReadonlyArray<string> => [...new Set([...text.matchAll(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g)].map((m) => m[1] ?? ''))].sort()

/** Whether `value` uses exactly the parameters of the key's English default (§5.2). */
export const samePlaceholders = (key: MarketingKey, value: string) => {
  const want = placeholdersOf(textDef(key).en)
  const got = placeholdersOf(value)
  return want.length === got.length && want.every((name, i) => got[i] === name)
}

/** The translation kept in code, if any. */
export const codeText = (key: MarketingKey, locale: Locale): string | undefined => textDef(key)[locale]

/** Published D1 values of one key by locale (`site_texts.value`); null or absent: no override. */
export type StoredValues = Readonly<Partial<Record<Locale, string | null>>>

/**
 * `resolveText` (docs/12 §5.2): D1 in `locale` → code in `locale` → D1 `en` → code `en`. An empty D1 value counts as a
 * value (a hidden FAQ item); a missing one falls through.
 */
export const resolveText = (key: MarketingKey, locale: Locale, stored: StoredValues): string => {
  const own = stored[locale]
  if (own !== undefined && own !== null) return own
  const code = codeText(key, locale)
  if (code !== undefined) return code
  const en = stored.en
  if (en !== undefined && en !== null) return en
  return textDef(key).en
}

/** Every key of the groups, resolved for one locale from D1 rows (`{ key, locale, value }`). */
export const resolveTexts = (
  groups: ReadonlyArray<TextGroup>,
  locale: Locale,
  rows: ReadonlyArray<{ readonly key: string; readonly locale: Locale; readonly value: string | null }>,
): Record<string, string> => {
  const stored = new Map<string, Partial<Record<Locale, string | null>>>()
  for (const row of rows) stored.set(row.key, { ...stored.get(row.key), [row.locale]: row.value })
  const out: Record<string, string> = {}
  for (const group of groups) for (const key of keysOfGroup(group)) out[key] = resolveText(key, locale, stored.get(key) ?? {})
  return out
}


/** A page's text lookup with the English default as the last resort (the dictionary may predate a new key). */
export const textLookup = (texts: MarketingTexts) => (key: MarketingKey, params?: Readonly<Record<string, string | number>>) =>
  formatText(texts[key] ?? textDef(key).en, params)

/** The groups a page reads: its own and `shared`. */
export const groupsOfPage = (page: TextGroup): ReadonlyArray<TextGroup> => (page === 'shared' ? ['shared'] : [page, 'shared'])

/**
 * Required keys of the page (and `shared`) without a value in `locale`, neither in D1 nor in code (docs/12 §6.2). `en`
 * is never missing: every key has its default.
 */
export const missingKeys = (page: TextGroup, locale: Locale, published: (key: MarketingKey) => string | null | undefined): ReadonlyArray<MarketingKey> => {
  if (locale === 'en') return []
  return groupsOfPage(page).flatMap((group) =>
    keysOfGroup(group).filter((key) => {
      if (!isRequired(key)) return false
      const value = published(key)
      if (value !== null && value !== undefined) return value === '' && textDef(key).hideable !== true
      return codeText(key, locale) === undefined
    }),
  )
}
