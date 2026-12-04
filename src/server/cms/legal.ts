/**
 * Pure helpers of the legal documents (docs/12 §8.2, Faz 6e). No I/O: the programs (programs/cms/legal.ts) load the
 * rows and the controller setting, these decide.
 */
import { CONTROLLER_KINDS, type LegalKind, type LegalTocEntry } from '#/shared/legalTypes'

/**
 * The DRAFT notice every seeded text starts with: a quote line beginning `**DRAFT` (`**TASLAK` in Turkish), and the
 * open items inside the text (`[[TO DECIDE: …]]`, `[[KARAR: …]]`). Publishing refuses a text that still carries any of
 * them, so a draft cannot go live before the owner and a lawyer reviewed it, decided the open items and removed the notice.
 */
const DRAFT_MARKER = /^[ \t]{0,3}>[ \t]*\*\*(?:DRAFT|TASLAK)\b|\[\[\s*(?:TO DECIDE|KARAR)\b/mu

export const hasDraftMarker = (markdown: string): boolean => DRAFT_MARKER.test(markdown)

/** `{{controller.name}}`, `{{controller.address}}`, `{{controller.email}}`: filled from `legal.controller` at publish. */
const PLACEHOLDER = /\{\{\s*controller\.(name|address|email)\s*\}\}/g

export const usesControllerPlaceholders = (markdown: string): boolean => {
  PLACEHOLDER.lastIndex = 0
  return PLACEHOLDER.test(markdown)
}

/** Whether publishing needs `legal.controller`: `privacy` and `kvkk` always, any other text when it names the controller. */
export const needsController = (kind: LegalKind, markdown: string): boolean => CONTROLLER_KINDS.includes(kind) || usesControllerPlaceholders(markdown)

export interface Controller {
  readonly name: string
  readonly address: string
  readonly email: string
}

/**
 * A setting value as markdown text: one line (an address may hold line breaks), and the characters that could start
 * markup (emphasis, links, HTML, tables, code) escaped, so a company name never changes the document's structure.
 */
export const inlineText = (value: string): string =>
  value
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(', ')
    .replace(/[\\`*_[\]<>|~#]/g, (c) => `\\${c}`)

/** The text with every controller placeholder filled (publish and preview). */
export const fillController = (markdown: string, controller: Controller): string =>
  markdown.replace(PLACEHOLDER, (_, field: 'name' | 'address' | 'email') => inlineText(controller[field]))

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'" }

const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, name: string) => {
    const known = ENTITIES[name.toLowerCase()]
    if (known !== undefined) return known
    if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10))
    return entity
  })

/**
 * The contents list of a stored legal text: its `h2` and `h3` headings with the ids the renderer gave them. Read from
 * the stored HTML (our own renderer's output, `<h2 id="x">…</h2>`), because `legal_documents` has no `toc` column; a
 * regex over that known shape is cheap enough for the public request.
 */
export const legalToc = (html: string): ReadonlyArray<LegalTocEntry> =>
  [...html.matchAll(/<h([23]) id="([^"]+)">([\s\S]*?)<\/h\1>/g)].map((match) => ({
    depth: Number(match[1]),
    id: decodeEntities(match[2] ?? ''),
    text: decodeEntities((match[3] ?? '').replace(/<[^>]*>/g, '')).trim(),
  }))
