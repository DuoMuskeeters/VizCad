import { useCallback, useEffect, useState } from 'react'
import { Button } from '#/components/ui/Button'
import { Field } from '#/components/ui/Field'
import { Input, Textarea } from '#/components/ui/Input'
import { InlineAlert } from '#/components/ui/Notice'
import { PageHeader } from '#/components/ui/PageHeader'
import { Skeleton } from '#/components/ui/Skeleton'
import { useToast } from '#/components/ui/Toast'
import { LOCALE_NAMES, LOCALES, type Locale } from '#/i18n/locales'
import { type AdminSettings, type PurgeSummary, SETTINGS_LIMITS, type SiteSettings } from '#/shared/cmsTypes'
import { useAdminInfo } from './AdminLayout'
import { ImageField } from './AssetsPage'
import { cmsCall, type CmsFailure } from './api'
import { failureText } from './failures'
import { type AdminText, useAdminText } from './text'

type Load = { readonly status: 'loading' } | { readonly status: 'error'; readonly failure: CmsFailure } | { readonly status: 'ready' }

interface Form {
  readonly legalName: string
  readonly sameAs: string
  readonly logoAssetId: string | null
  readonly contactRecipient: string
  readonly defaultOg: Readonly<Record<Locale, string | null>>
  readonly controllerName: string
  readonly controllerAddress: string
  readonly controllerEmail: string
}

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/

const formOf = (s: SiteSettings): Form => ({
  legalName: s.legalName ?? '',
  sameAs: s.sameAs.join('\n'),
  logoAssetId: s.logoAssetId,
  contactRecipient: s.contactRecipient ?? '',
  defaultOg: Object.fromEntries(LOCALES.map((l) => [l, s.defaultOg[l] ?? null])) as Record<Locale, string | null>,
  controllerName: s.legalController?.name ?? '',
  controllerAddress: s.legalController?.address ?? '',
  controllerEmail: s.legalController?.email ?? '',
})

const blank = (value: string) => (value.trim() === '' ? null : value.trim())

/**
 * The settings a form asks for, or the field errors that keep it from the server (the server checks the same rules,
 * programs/cms/settings.ts). Exported for the tests.
 */
export const settingsOf = (form: Form, text: AdminText): { readonly settings: SiteSettings } | { readonly errors: Readonly<Record<string, string>> } => {
  const errors: Record<string, string> = {}
  const links = form.sameAs.split('\n').map((l) => l.trim()).filter((l) => l !== '')
  if (links.length > SETTINGS_LIMITS.sameAs || links.some((l) => !/^https:\/\/[^/\\\s]+\S*$/.test(l) || l.length > SETTINGS_LIMITS.link)) errors['sameAs'] = text.settings.sameAsInvalid
  const recipient = blank(form.contactRecipient)
  if (recipient !== null && !EMAIL.test(recipient)) errors['contactRecipient'] = text.settings.emailInvalid
  const controller = [blank(form.controllerName), blank(form.controllerAddress), blank(form.controllerEmail)] as const
  const filled = controller.filter((v) => v !== null).length
  if (filled > 0 && filled < 3) errors['controller'] = text.settings.controllerPartial
  if (controller[2] !== null && !EMAIL.test(controller[2])) errors['controllerEmail'] = text.settings.emailInvalid
  if (Object.keys(errors).length > 0) return { errors }
  const [name, address, email] = controller
  return {
    settings: {
      legalName: blank(form.legalName),
      sameAs: links,
      logoAssetId: form.logoAssetId,
      contactRecipient: recipient,
      defaultOg: form.defaultOg,
      legalController: name !== null && address !== null && email !== null ? { name, address, email } : null,
    },
  }
}

/**
 * `/admin/cms/settings` (docs/12 §9 "Ayarlar", §1.3 `site_settings`): organization name, official profiles, logo, the
 * contact form recipient, default social images per locale and the data controller. One save writes every setting and
 * purges the host (settings are in every page's head).
 */
export const SettingsPage = () => {
  const { text } = useAdminText()
  const { toast } = useToast()
  const { purgeConfigured } = useAdminInfo()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [form, setForm] = useState<Form | null>(null)
  const [saved, setSaved] = useState<Form | null>(null)
  const [images, setImages] = useState<Readonly<Record<string, string>>>({})
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState(false)
  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoad({ status: 'loading' })
    void cmsCall<AdminSettings>('getSettings').then((result) => {
      if (cancelled) return
      if (!result.ok) return setLoad({ status: 'error', failure: result })
      setForm(formOf(result.data.settings))
      setSaved(formOf(result.data.settings))
      setImages(result.data.images)
      setErrors({})
      setLoad({ status: 'ready' })
    })
    return () => {
      cancelled = true
    }
  }, [attempt])

  if (load.status !== 'ready' || form === null)
    return load.status === 'error' ? (
      <InlineAlert title={failureText(text, load.failure)} action={<Button onClick={reload}>{text.gate.retry}</Button>} />
    ) : (
      <div className="grid gap-3" aria-busy="true">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  const set = (patch: Partial<Form>) => {
    setForm((f) => (f === null ? f : { ...f, ...patch }))
    setErrors({})
  }
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)
  const imageOf = (id: string | null) => (id === null || images[id] === undefined ? null : { url: images[id] })

  const save = async () => {
    const checked = settingsOf(form, text)
    if ('errors' in checked) return setErrors(checked.errors)
    setBusy(true)
    const result = await cmsCall<{ settings: SiteSettings; host: boolean; purge: PurgeSummary | null }>('saveSettings', { ...checked.settings })
    setBusy(false)
    if (!result.ok) {
      if (result.error === 'TextTooLong' && result.field !== undefined) return setErrors({ [result.field]: text.errors.tooLong(result.max ?? 0) })
      return toast({ title: failureText(text, result), tone: 'danger' })
    }
    toast({ title: result.data.purge !== null && result.data.purge.queued === 0 ? text.settings.saved : text.settings.savedQueued, tone: 'success' })
    reload()
  }

  return (
    <>
      <PageHeader
        title={text.settings.title}
        subtitle={text.settings.subtitle}
        actions={
          <Button variant="primary" loading={busy} onClick={() => void save()} {...(!purgeConfigured ? { disabledReason: text.gate.purgeOff } : dirty ? {} : { disabledReason: text.texts.noChanges })}>
            {text.settings.save}
          </Button>
        }
      />
      <div className="grid max-w-180 gap-8">
        <section aria-labelledby="org-title" className="grid gap-4">
          <h2 id="org-title" className="text-lg font-heading text-text">
            {text.settings.organization}
          </h2>
          <Field label={text.settings.legalName} hint={text.settings.legalNameHint} error={errors['legalName']}>
            <Input value={form.legalName} maxLength={SETTINGS_LIMITS.legalName} autoComplete="organization" onChange={(e) => set({ legalName: e.target.value })} />
          </Field>
          <Field label={text.settings.sameAs} hint={text.settings.sameAsHint} error={errors['sameAs']}>
            <Textarea value={form.sameAs} rows={4} autoCapitalize="none" spellCheck={false} placeholder="https://www.linkedin.com/company/…" onChange={(e) => set({ sameAs: e.target.value })} />
          </Field>
          <ImageField
            label={text.settings.logo}
            image={imageOf(form.logoAssetId)}
            chooseLabel={text.settings.chooseLogo}
            removeLabel={text.settings.removeLogo}
            emptyLabel={text.settings.noLogo}
            aspect="aspect-square max-w-40"
            onPick={(asset) => {
              setImages((i) => ({ ...i, [asset.id]: asset.url }))
              set({ logoAssetId: asset.id })
            }}
            onRemove={() => set({ logoAssetId: null })}
          />
        </section>

        <section aria-labelledby="contact-title" className="grid gap-4">
          <h2 id="contact-title" className="text-lg font-heading text-text">
            {text.settings.contact}
          </h2>
          <Field label={text.settings.recipient} hint={text.settings.recipientHint} error={errors['contactRecipient']}>
            <Input type="email" value={form.contactRecipient} maxLength={SETTINGS_LIMITS.email} autoComplete="email" onChange={(e) => set({ contactRecipient: e.target.value })} />
          </Field>
        </section>

        <section aria-labelledby="og-title" className="grid gap-4">
          <div className="grid gap-1">
            <h2 id="og-title" className="text-lg font-heading text-text">
              {text.settings.defaultOg}
            </h2>
            <p className="text-sm text-text-3">{text.settings.defaultOgHint}</p>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            {LOCALES.map((locale) => (
              <ImageField
                key={locale}
                label={LOCALE_NAMES[locale]}
                image={imageOf(form.defaultOg[locale])}
                chooseLabel={text.settings.chooseOg}
                removeLabel={text.settings.removeOg}
                emptyLabel={text.settings.noOg}
                onPick={(asset) => {
                  setImages((i) => ({ ...i, [asset.id]: asset.url }))
                  set({ defaultOg: { ...form.defaultOg, [locale]: asset.id } })
                }}
                onRemove={() => set({ defaultOg: { ...form.defaultOg, [locale]: null } })}
              />
            ))}
          </div>
        </section>

        <section aria-labelledby="controller-title" className="grid gap-4">
          <div className="grid gap-1">
            <h2 id="controller-title" className="text-lg font-heading text-text">
              {text.settings.controller}
            </h2>
            <p className="text-sm text-text-3">{text.settings.controllerHint}</p>
          </div>
          {errors['controller'] === undefined ? null : (
            <p role="alert" className="text-sm font-medium text-danger">
              {errors['controller']}
            </p>
          )}
          <Field label={text.settings.controllerName} error={errors['controllerName']}>
            <Input value={form.controllerName} maxLength={SETTINGS_LIMITS.controllerName} onChange={(e) => set({ controllerName: e.target.value })} />
          </Field>
          <Field label={text.settings.controllerAddress} error={errors['controllerAddress']}>
            <Textarea value={form.controllerAddress} rows={3} maxLength={SETTINGS_LIMITS.controllerAddress} onChange={(e) => set({ controllerAddress: e.target.value })} />
          </Field>
          <Field label={text.settings.controllerEmail} error={errors['controllerEmail']}>
            <Input type="email" value={form.controllerEmail} maxLength={SETTINGS_LIMITS.email} onChange={(e) => set({ controllerEmail: e.target.value })} />
          </Field>
        </section>
      </div>
    </>
  )
}
