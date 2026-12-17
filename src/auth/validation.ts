import type { I18nKey } from '#/i18n'
import { DISPLAY_NAME_MAX, isEmailAddress, LINK_LIKE, ONE_LINE } from '#/shared/validation'

export const MIN_PASSWORD = 8
export const MAX_PASSWORD = 128
export const MAX_NAME = DISPLAY_NAME_MAX

/** The server's DisplayName rules (src/shared/validation.ts; validation.test.ts pins the two together), plus required. */
export const validateName = (value: string): I18nKey | null => {
  const name = value.trim()
  if (name === '') return 'auth.signUp.nameRequired'
  if (name.length > MAX_NAME) return 'auth.signUp.nameTooLong'
  if (!ONE_LINE.test(value) || LINK_LIKE.test(name)) return 'auth.signUp.nameInvalid'
  return null
}

export const validateEmail = (value: string): I18nKey | null => (isEmailAddress(value) ? null : 'auth.signUp.emailInvalid')

export const validateNewPassword = (value: string): I18nKey | null => {
  if (value.length < MIN_PASSWORD) return 'auth.signUp.passwordTooShort'
  if (value.length > MAX_PASSWORD) return 'common.passwordTooLong'
  return null
}

export const validateCurrentPassword = (value: string): I18nKey | null => (value === '' ? 'auth.signIn.passwordRequired' : null)

export const normalizeEmail = (value: string) => value.trim().toLowerCase()
