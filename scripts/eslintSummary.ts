/**
 * ESLint formatter for `pnpm lint`: every error in full, warnings as one count per rule (the burn-down table in
 * docs/reviews/2026-12-07/README.md, Dalga B). `pnpm lint:all` prints every warning.
 */
type Message = { readonly ruleId: string | null; readonly severity: number; readonly line: number; readonly column: number; readonly message: string }
type Result = { readonly filePath: string; readonly messages: ReadonlyArray<Message> }

export default (results: ReadonlyArray<Result>): string => {
  const root = `${process.cwd()}/`
  const errors: Array<string> = []
  const warnings = new Map<string, number>()
  for (const result of results) {
    for (const m of result.messages) {
      const rule = m.ruleId ?? 'parse'
      if (m.severity === 2) errors.push(`${result.filePath.replace(root, '')}:${m.line}:${m.column}  ${m.message}  ${rule}`)
      else warnings.set(rule, (warnings.get(rule) ?? 0) + 1)
    }
  }
  const total = [...warnings.values()].reduce((a, b) => a + b, 0)
  const lines = [...warnings].sort(([a], [b]) => a.localeCompare(b)).map(([rule, count]) => `  ${String(count).padStart(4)}  ${rule}`)
  return [
    ...errors,
    total > 0 ? `lint: ${total} burn-down warnings (pnpm lint:all lists them)\n${lines.join('\n')}` : 'lint: no warnings',
    errors.length > 0 ? `lint: ${errors.length} errors` : 'lint: 0 errors',
  ].join('\n')
}
