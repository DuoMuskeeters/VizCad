import { type MarketingTexts, textLookup } from '#/i18n/marketing'
import { CONTACT_LIMITS, type ContactFailure } from '#/shared/contact'

/**
 * Contact page texts (docs/12 §8.1, 03 §2.18). The keys live in the site text registry (`contact` group,
 * `src/i18n/marketing.ts`) with all five locales in code; the admin overrides them per locale (D1 → code[locale] →
 * code[en], `resolveText`). The page gets them resolved from its data (`getPublicPage`); this module only gives the form
 * a flat object with the `{max}` parameters filled in. Title and description of `<head>` come from `page_seo` (`seo`).
 */
export const contactTexts = (texts: MarketingTexts) => {
  const t = textLookup(texts)
  return {
    title: t('contact.title'),
    lead: t('contact.lead'),
    name: t('contact.field.name'),
    email: t('contact.field.email'),
    company: t('contact.field.company'),
    optional: t('contact.field.optional'),
    message: t('contact.field.message'),
    submit: t('contact.submit'),
    sending: t('contact.sending'),
    privacy: t('contact.privacy'),
    noScript: t('contact.noScript'),
    nameRequired: t('contact.error.nameRequired'),
    nameTooLong: t('contact.error.nameTooLong', { max: CONTACT_LIMITS.name }),
    nameInvalid: t('contact.error.nameInvalid'),
    emailRequired: t('contact.error.emailRequired'),
    emailInvalid: t('contact.error.emailInvalid'),
    companyTooLong: t('contact.error.companyTooLong', { max: CONTACT_LIMITS.company }),
    companyInvalid: t('contact.error.companyInvalid'),
    messageRequired: t('contact.error.messageRequired'),
    messageTooLong: t('contact.error.messageTooLong', { max: CONTACT_LIMITS.message }),
    failInvalid: t('contact.fail.invalid'),
    failCaptcha: t('contact.fail.captcha'),
    failRate: t('contact.fail.rate'),
    failUnavailable: t('contact.fail.unavailable'),
    sentTitle: t('contact.sent.title'),
    sent: t('contact.sent.body'),
    failedTitle: t('contact.failed.title'),
    back: t('contact.back'),
    home: t('contact.home'),
  }
}

export type ContactTexts = ReturnType<typeof contactTexts>

export const failureText = (texts: ContactTexts, failure: ContactFailure): string =>
  failure === 'invalid' ? texts.failInvalid : failure === 'captcha' ? texts.failCaptcha : failure === 'rate' ? texts.failRate : texts.failUnavailable
