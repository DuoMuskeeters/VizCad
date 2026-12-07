/** Where to go after signing in. Only same-site paths count; anything else is dropped (no open redirects). */
export const safeNext = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > 300) return undefined
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\') || /[\u0000-\u001f]/.test(value)) return undefined
  return value
}

const NEXT_KEY = 'vizcad_next'
const SUGGESTION_KEY = 'vizcad_team_suggestion_dismissed'

const store = (): Storage | null => {
  try {
    return localStorage
  } catch {
    return null
  }
}

/** Keeps the page to return to across sign-up and e-mail verification (another tab may finish the flow). */
export const rememberNext = (path: string) => {
  const safe = safeNext(path)
  if (safe) store()?.setItem(NEXT_KEY, safe)
}

export const takeNext = (): string | undefined => {
  const storage = store()
  const value = safeNext(storage?.getItem(NEXT_KEY))
  storage?.removeItem(NEXT_KEY)
  return value
}

/**
 * Where a finished sign-in goes (C-M10): the page named in this URL first, then one stored by a sign-up (verified in
 * another tab or device), then the app. The stored one is always cleared, so it never wins over a later explicit one.
 */
export const nextAfterSignIn = (next: string | undefined): string => {
  const stored = takeNext()
  return next ?? stored ?? '/app'
}

export const teamSuggestionDismissed = (): boolean => store()?.getItem(SUGGESTION_KEY) === '1'

export const dismissTeamSuggestion = () => store()?.setItem(SUGGESTION_KEY, '1')
