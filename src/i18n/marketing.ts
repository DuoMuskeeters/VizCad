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

/**
 * Page groups. A page reads its own group plus `shared` (top bar and footer). `contact` texts come with the contact
 * form; `blog` and `legal` (page shells) are registered when those shells read the CMS.
 */
export const textGroups = ['shared', 'landing', 'pricing', 'faq', 'contact', 'blog', 'legal'] as const
export type TextGroup = (typeof textGroups)[number]

export interface TextDef {
  readonly group: TextGroup
  /** Longest value in characters (the server refuses longer with `TextTooLong`). */
  readonly max: number
  /**
   * A page may go live in a locale only when every required key of the page (and of `shared`) has a value in that
   * locale, in D1 or in code (docs/12 §6.2). Default true.
   */
  readonly required?: boolean
  /** An empty value is allowed and hides the item in that locale (FAQ questions, §5.1). */
  readonly hideable?: boolean
  readonly en: string
  /** Translations kept in code (the `app.ts`/`files.ts` pattern). Turkish is complete; others are admin work. */
  readonly tr?: string
  readonly de?: string
  readonly es?: string
  readonly fr?: string
}

/** FAQ items in display order. Adding a question is a code change (§5.1); admins change the texts. */
export const faqItems = ['what', 'formats', 'install', 'share', 'guests', 'download', 'plan'] as const
export type FaqItem = (typeof faqItems)[number]

export const LLMS_SUMMARY_EN =
  'VizCad is a web app for teams to upload, view, share and comment on 3D CAD files (STEP, IGES, STL and more) in the browser, with workspaces, roles and share links.'

export const marketingTexts = {
  // Top bar and footer, on every marketing page (a change purges the whole host, §7.4).
  'shared.nav.signIn': { group: 'shared', max: 30, en: 'Sign in', tr: 'Giriş yap' },
  'shared.nav.startFree': { group: 'shared', max: 30, en: 'Start free', tr: 'Ücretsiz başla' },
  'shared.footer.pricing': { group: 'shared', max: 30, en: 'Pricing', tr: 'Fiyatlandırma' },
  'shared.footer.faq': { group: 'shared', max: 30, en: 'FAQ', tr: 'SSS' },
  'shared.footer.blog': { group: 'shared', max: 30, en: 'Blog', tr: 'Blog' },
  'shared.footer.contact': { group: 'shared', max: 30, en: 'Contact', tr: 'İletişim' },
  'shared.footer.privacy': { group: 'shared', max: 30, en: 'Privacy', tr: 'Gizlilik' },
  'shared.footer.terms': { group: 'shared', max: 30, en: 'Terms', tr: 'Koşullar' },
  // A page whose data failed to load (500): only code texts are available then.
  'shared.error.title': { group: 'shared', max: 60, en: 'Something broke', tr: 'Bir şeyler bozuldu' },
  'shared.error.body': { group: 'shared', max: 200, en: 'We could not load this page. Try again in a moment.', tr: 'Bu sayfayı yükleyemedik. Birazdan tekrar dene.' },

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
} as const satisfies Record<string, TextDef>

export type MarketingKey = keyof typeof marketingTexts
export type MarketingTexts = Readonly<Partial<Record<MarketingKey, string>>>

const registry: Readonly<Record<string, TextDef>> = marketingTexts
export const marketingKeys = Object.keys(marketingTexts) as ReadonlyArray<MarketingKey>

export const isMarketingKey = (key: string): key is MarketingKey => Object.hasOwn(registry, key)

export const textDef = (key: MarketingKey): TextDef => registry[key] as TextDef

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

/** `{name}` → the parameter; unknown parameters stay as written. */
export const formatText = (text: string, params: Readonly<Record<string, string | number>> = {}) =>
  text.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (whole, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : whole))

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
