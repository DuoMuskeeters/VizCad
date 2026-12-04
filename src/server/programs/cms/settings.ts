/**
 * Site settings behind `/api/cms` (docs/12 §1.3 `site_settings`, §3.2 `getSettings`, `saveSettings`, §9 "Ayarlar").
 * Keys are typed here; each stored value (JSON) is decoded with Schema, and a value of the wrong shape reads as unset.
 *
 * - `organization.legalName`, `organization.sameAs` (https URLs), `organization.logoAssetId`: the Organization JSON-LD.
 * - `contact.recipient`: where the contact form sends messages (the contact form reads it).
 * - `defaultOg.{locale}`: the social image of pages without their own (§6.8).
 * - `legal.controller`: the data controller (name, address, email) for the privacy texts (6e).
 *
 * Settings are in every page's head, so a save purges the host. Without purge config: `CacheError`, nothing written.
 */
import { eq, inArray } from 'drizzle-orm'
import { Effect, Option, Schema } from 'effect'
import { type AdminSettings, type LegalController, SETTINGS_LIMITS, type SiteSettings } from '#/shared/cmsTypes'
import { LOCALES, type Locale } from '#/shared/marketingRoutes'
import { affectedUrls } from '../../cms/affectedUrls'
import * as schema from '../../db/schema'
import { AssetUnavailable, TextTooLong, ValidationError } from '../../errors'
import { AppConfig } from '../../services/AppConfig'
import { Db } from '../../services/Db'
import { fromUnixSeconds } from '../../time'
import { drainCachePurges, enqueuePurges, PUBLISH_MAX_CALLS } from '../cachePurges'
import type { Caller } from '../shared'
import { nowSeconds, runBatch } from '../shared'
import { blogImagePath } from './blog'
import { requireConfigured } from './cache'

const ss = schema.siteSettings

const defaultOgKey = (locale: Locale) => `defaultOg.${locale}` as const

/** Every key this module owns. */
export const SETTING_KEYS = [
  'organization.legalName',
  'organization.sameAs',
  'organization.logoAssetId',
  'contact.recipient',
  'legal.controller',
  ...LOCALES.map(defaultOgKey),
] as const

const Https = Schema.String.check(Schema.isPattern(/^https:\/\/[^/\\\s]+\S*$/))
/** One line, no control characters (an email goes into a header, docs/12 §3.1). */
const Email = Schema.String.check(Schema.isPattern(/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/))
const ControllerSchema = Schema.Struct({ name: Schema.String, address: Schema.String, email: Email })

const decodeOption = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) => Schema.decodeUnknownOption(schema)
const asString = decodeOption(Schema.String)
const asSameAs = decodeOption(Schema.Array(Https))
const asController = decodeOption(ControllerSchema)

const nonEmpty = (value: unknown) => {
  const decoded = asString(value)
  return Option.isSome(decoded) && decoded.value.trim() !== '' ? decoded.value : null
}

/** The typed settings from the stored rows; a malformed value reads as unset. */
export const decodeSettings = (rows: ReadonlyArray<{ readonly key: string; readonly value: unknown }>): SiteSettings => {
  const value = (key: string) => rows.find((row) => row.key === key)?.value
  const sameAs = asSameAs(value('organization.sameAs'))
  const controller = asController(value('legal.controller'))
  return {
    legalName: nonEmpty(value('organization.legalName')),
    sameAs: Option.isSome(sameAs) ? sameAs.value.filter((url) => URL.canParse(url)) : [],
    logoAssetId: nonEmpty(value('organization.logoAssetId')),
    contactRecipient: nonEmpty(value('contact.recipient')),
    defaultOg: Object.fromEntries(LOCALES.map((locale) => [locale, nonEmpty(value(defaultOgKey(locale)))])),
    legalController: Option.isSome(controller) ? controller.value : null,
  }
}

const imageIds = (settings: SiteSettings) =>
  [settings.logoAssetId, ...LOCALES.map((locale) => settings.defaultOg[locale] ?? null)].filter((id): id is string => id !== null)

/** `getSettings`: the typed settings and the URLs of the images they name. */
export const getSettings = Effect.fn('getSettings')(function* () {
  const db = yield* Db
  const rows = yield* db.use((d) => d.select({ key: ss.key, value: ss.value }).from(ss).where(inArray(ss.key, [...SETTING_KEYS])))
  const settings = decodeSettings(rows)
  const ids = imageIds(settings)
  const assets = ids.length === 0 ? [] : yield* db.use((d) => d.select({ id: schema.cmsAssets.id, r2Key: schema.cmsAssets.r2Key }).from(schema.cmsAssets).where(inArray(schema.cmsAssets.id, ids)))
  return { settings, images: Object.fromEntries(assets.map((a) => [a.id, blogImagePath(a.r2Key)])) } satisfies AdminSettings
})

const trimmed = (value: string | null) => (value === null || value.trim() === '' ? null : value.trim())

const checkText = Effect.fnUntraced(function* (field: string, value: string | null, max: number) {
  if (value === null) return null
  if (value.length > max) return yield* new TextTooLong({ field, max })
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(value)) return yield* new ValidationError({ message: 'control characters in settings' })
  return value
})

const checkEmail = Effect.fnUntraced(function* (field: string, value: string | null) {
  const email = yield* checkText(field, value, SETTINGS_LIMITS.email)
  if (email !== null && !Schema.is(Email)(email)) return yield* new ValidationError({ message: `${field} must be an email address` })
  return email
})

/** Validated settings, normalised (trimmed, blanks to null). */
const checkSettings = Effect.fnUntraced(function* (input: SiteSettings) {
  const legalName = yield* checkText('legalName', trimmed(input.legalName), SETTINGS_LIMITS.legalName)
  const links = [...new Set(input.sameAs.map((l) => l.trim()).filter((l) => l !== ''))]
  if (links.length > SETTINGS_LIMITS.sameAs) return yield* new TextTooLong({ field: 'sameAs', max: SETTINGS_LIMITS.sameAs })
  for (const link of links) {
    if (link.length > SETTINGS_LIMITS.link) return yield* new TextTooLong({ field: 'sameAs', max: SETTINGS_LIMITS.link })
    if (!Schema.is(Https)(link) || !URL.canParse(link)) return yield* new ValidationError({ message: 'sameAs must be https URLs' })
  }
  const contactRecipient = yield* checkEmail('contactRecipient', trimmed(input.contactRecipient))
  let legalController: LegalController | null = null
  if (input.legalController !== null) {
    const name = yield* checkText('controllerName', trimmed(input.legalController.name), SETTINGS_LIMITS.controllerName)
    // The address may span lines (a textarea): CRLF becomes LF, other control characters are refused.
    const address = yield* checkText('controllerAddress', trimmed(input.legalController.address.replace(/\r\n?/g, '\n')), SETTINGS_LIMITS.controllerAddress)
    const email = yield* checkEmail('controllerEmail', trimmed(input.legalController.email))
    const filled = [name, address, email].filter((v) => v !== null).length
    // All three or none: a half-filled controller would let a privacy text go live without a contact (6e).
    if (filled > 0 && filled < 3) return yield* new ValidationError({ message: 'legal controller needs name, address and email' })
    if (name !== null && address !== null && email !== null) legalController = { name, address, email }
  }
  const defaultOg = Object.fromEntries(LOCALES.map((locale) => [locale, trimmed(input.defaultOg[locale] ?? null)])) as Record<Locale, string | null>
  return { legalName, sameAs: links, logoAssetId: trimmed(input.logoAssetId), contactRecipient, defaultOg, legalController } satisfies SiteSettings
})

/** `saveSettings`: every setting in one batch (unset keys are removed), and a host purge. */
export const saveSettings = Effect.fn('saveSettings')(function* (input: SiteSettings, caller: Caller) {
  const settings = yield* checkSettings(input)
  const db = yield* Db
  const ids = [...new Set(imageIds(settings))]
  if (ids.length > 0) {
    const found = yield* db.use((d) => d.select({ id: schema.cmsAssets.id }).from(schema.cmsAssets).where(inArray(schema.cmsAssets.id, ids)))
    if (found.length !== ids.length) return yield* new AssetUnavailable()
  }
  yield* requireConfigured
  const { siteUrl } = yield* AppConfig
  const targets = affectedUrls(siteUrl, { kind: 'settings' })
  const nowS = yield* nowSeconds
  const updatedAt = fromUnixSeconds(nowS)
  const values: ReadonlyArray<readonly [string, unknown]> = [
    ['organization.legalName', settings.legalName],
    ['organization.sameAs', settings.sameAs.length === 0 ? null : settings.sameAs],
    ['organization.logoAssetId', settings.logoAssetId],
    ['contact.recipient', settings.contactRecipient],
    ['legal.controller', settings.legalController],
    ...LOCALES.map((locale) => [defaultOgKey(locale), settings.defaultOg[locale] ?? null] as const),
  ]
  yield* runBatch((d) => [
    ...values.map(([key, value]) =>
      value === null
        ? d.delete(ss).where(eq(ss.key, key))
        : d.insert(ss).values({ key, value, updatedAt, updatedByUserId: caller.userId }).onConflictDoUpdate({ target: ss.key, set: { value, updatedAt, updatedByUserId: caller.userId } }),
    ),
    ...enqueuePurges(d, { targets, hostname: siteUrl.hostname, reason: 'settings', now: nowS }),
  ])
  const purge = yield* drainCachePurges({ maxCalls: PUBLISH_MAX_CALLS }).pipe(
    Effect.catch((error) => Effect.logWarning('cms purge after settings failed').pipe(Effect.annotateLogs({ error: error._tag }), Effect.as(null))),
  )
  return { settings, host: targets.host, purge }
})
