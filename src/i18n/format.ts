/**
 * `{name}` → the parameter, in one pass with a replacement function: a value is inserted as written (no `$&` patterns, and
 * a `{x}` inside a value is never substituted again). Unknown parameters stay as written. No React, no registry: every
 * text path (app dictionary and marketing registry) shares it.
 */
export const formatText = (text: string, params: Readonly<Record<string, string | number>> = {}) =>
  text.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (whole, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : whole))
