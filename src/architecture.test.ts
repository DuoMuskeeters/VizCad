/**
 * CLAUDE.md invariants that a lint rule cannot express cleanly because they need the import graph or a file list
 * (docs/reviews/2026-12-07/review-2-architecture.md, "Checks that are not lint rules"). Each failure lists the files.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const SRC = join(ROOT, 'src')
const rel = (file: string) => relative(ROOT, file)

const walk = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : []
  })
const ALL = walk(SRC)
const isTest = (file: string) => /\.test\.tsx?$/.test(file) || file.includes('/src/server/testing/')

const parsed = new Map<string, ts.SourceFile>()
const parse = (file: string): ts.SourceFile => {
  const found = parsed.get(file)
  if (found !== undefined) return found
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  parsed.set(file, source)
  return source
}
const lineOf = (node: ts.Node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1
const visit = (node: ts.Node, fn: (node: ts.Node) => void) => {
  fn(node)
  node.forEachChild((child) => visit(child, fn))
}

/** `serverSide`: an `import()` inside a route's `server.handlers` or a `createServerFn(…).handler(…)`, which run only on the server. */
type Import = { readonly specifier: string; readonly dynamic: boolean; readonly serverSide: boolean; readonly line: number }

/** Names of top-level functions a file passes as route server handlers (`server: { handlers: { GET: model } }`). */
const handlerNames = (source: ts.SourceFile): ReadonlySet<string> => {
  const names = new Set<string>()
  visit(source, (node) => {
    if (!ts.isPropertyAssignment(node) || !ts.isIdentifier(node.name) || node.name.text !== 'handlers' || !ts.isObjectLiteralExpression(node.initializer)) return
    for (const property of node.initializer.properties) {
      if (ts.isShorthandPropertyAssignment(property)) names.add(property.name.text)
      else if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer)) names.add(property.initializer.text)
    }
  })
  return names
}

const inServerHandler = (node: ts.Node, handlers: ReadonlySet<string>): boolean => {
  for (let at: ts.Node | undefined = node.parent; at !== undefined; at = at.parent) {
    if (ts.isPropertyAssignment(at) && ts.isIdentifier(at.name) && at.name.text === 'handlers') return true
    if (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression) && at.expression.name.text === 'handler') return true
    if ((ts.isVariableDeclaration(at) || ts.isFunctionDeclaration(at)) && at.name !== undefined && ts.isIdentifier(at.name) && handlers.has(at.name.text)) return true
  }
  return false
}

/** Value imports of a file: static imports and re-exports (type-only ones skipped) and `import('…')` with a literal. */
const importsOf = (file: string): ReadonlyArray<Import> => {
  const found: Array<Import> = []
  const source = parse(file)
  const handlers = handlerNames(source)
  visit(source, (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const typeOnly =
        clause !== undefined &&
        (clause.isTypeOnly ||
          (clause.name === undefined &&
            clause.namedBindings !== undefined &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((element) => element.isTypeOnly)))
      if (!typeOnly) found.push({ specifier: node.moduleSpecifier.text, dynamic: false, serverSide: false, line: lineOf(node) })
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier) && !node.isTypeOnly) {
      found.push({ specifier: node.moduleSpecifier.text, dynamic: false, serverSide: false, line: lineOf(node) })
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments
      if (arg !== undefined && ts.isStringLiteralLike(arg)) found.push({ specifier: arg.text, dynamic: true, serverSide: inServerHandler(node, handlers), line: lineOf(node) })
    }
  })
  return found
}

/** A source file for `#/…` and relative specifiers; undefined for packages and assets. */
const resolve = (from: string, specifier: string): string | undefined => {
  const base = specifier.startsWith('#/') ? join(SRC, specifier.slice(2)) : specifier.startsWith('.') ? join(dirname(from), specifier) : undefined
  if (base === undefined) return undefined
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (/\.tsx?$/.test(candidate) && ALL.includes(candidate)) return candidate
  }
  return undefined
}

const inServer = (file: string) => file.startsWith(join(SRC, 'server') + '/') || file === join(SRC, 'server.ts')
const SERVER_PACKAGES = /^(effect|@effect\/|drizzle-orm|better-auth|aws4fetch|cloudflare:workers)(\/|$)/

describe('client bundle', () => {
  // Route files and the router are what the client build starts from; `.client.tsx` and other lazy chunks are
  // reached through their dynamic imports. Server code and server packages are loaded only with `import()` inside a
  // route's `server.handlers` or a server function's `.handler()`: TanStack Start keeps those on the server, so that
  // edge is not followed. Anywhere else, a server import is a failure.
  const entries = [join(SRC, 'router.tsx'), ...ALL.filter((file) => file.startsWith(join(SRC, 'routes') + '/') && !isTest(file))]
  const reached = new Map<string, string>()
  const problems: Array<string> = []
  const queue = entries.map((file) => ({ file, via: 'entry' }))
  while (queue.length > 0) {
    const next = queue.shift()
    if (next === undefined || reached.has(next.file)) continue
    reached.set(next.file, next.via)
    for (const { specifier, serverSide, line } of importsOf(next.file)) {
      if (serverSide) continue
      const where = `${rel(next.file)}:${line}`
      if (SERVER_PACKAGES.test(specifier)) {
        problems.push(`${where} imports ${specifier} (server-only package) [reached from ${next.via}]`)
        continue
      }
      const target = resolve(next.file, specifier)
      if (target === undefined) continue
      if (inServer(target)) {
        problems.push(`${where} imports ${rel(target)} (server code: import() it inside a server handler) [reached from ${next.via}]`)
        continue
      }
      queue.push({ file: target, via: rel(next.file) })
    }
  }

  it('reaches the app (the walk finds the client graph)', () => {
    expect(reached.size).toBeGreaterThan(200)
    expect(reached.has(join(SRC, 'viewer/Viewer.client.tsx'))).toBe(true)
  })

  it('never reaches effect, drizzle, better-auth, aws4fetch, cloudflare:workers or src/server', () => {
    expect(problems).toEqual([])
  })
})

/** Deliberately Effect-free (CLAUDE.md "Exceptions"): health check, edge-cache hit path, RateLimiter Durable Object. */
const EFFECT_FREE = ['src/server.ts', 'src/server/services/D1Health.ts', 'src/server/services/EdgeCache.ts']
const serverFiles = ALL.filter((file) => inServer(file) && !isTest(file) && !EFFECT_FREE.includes(rel(file)) && !rel(file).startsWith('src/server/durable/'))

describe('server code', () => {
  it('has no try/catch or throw (Effect.try / tagged errors)', () => {
    const found: Array<string> = []
    for (const file of serverFiles) {
      visit(parse(file), (node) => {
        if (ts.isTryStatement(node)) found.push(`${rel(file)}:${lineOf(node)} try`)
        if (ts.isThrowStatement(node)) found.push(`${rel(file)}:${lineOf(node)} throw`)
      })
    }
    expect(found).toEqual([])
  })

  it('imports live layers (*.live.ts) only where layers are wired, or from that service’s own tests', () => {
    const wiring = (file: string) =>
      rel(file) === 'src/server/services/live.ts' || /\.live\.ts$/.test(file) || /^src\/server\/http\/entry\.[^/]+\.ts$/.test(rel(file))
    const ownTest = (file: string, live: string) => {
      const service = live.replace(/\.live\.ts$/, '')
      return dirname(file) === dirname(live) && file.startsWith(`${service}.`) && isTest(file)
    }
    const found: Array<string> = []
    for (const file of ALL) {
      for (const { specifier, line } of importsOf(file)) {
        const target = resolve(file, specifier)
        if (target === undefined || !target.endsWith('.live.ts')) continue
        if (!wiring(file) && !ownTest(file, target)) found.push(`${rel(file)}:${line} imports ${rel(target)}`)
      }
    }
    expect(found).toEqual([])
  })
})

/**
 * Core (files, viewer, sharing, comments) knows only `workspaceId` and a permission result (CLAUDE.md "Domain
 * layering"). Today's violations are listed in ALLOWED; A-F3 (docs/reviews/2026-12-07/review-2-architecture.md F3)
 * moves them out. The list may only shrink: a fixed entry must be removed, or this test fails.
 */
const CORE = ['files', 'comments', 'links', 'shareLinks', 'shared', 'sharedFiles', 'versions', 'trash', 'uploads', 'move', 'scenes', 'delivery', 'derivatives', 'fileContext', 'activity'].map(
  (name) => `src/server/programs/${name}.ts`,
)
const ALLOWED: Readonly<Record<string, ReadonlyArray<string>>> = {
  'src/server/programs/comments.ts': ['tenancy tables'],
  'src/server/programs/derivatives.ts': ['Entitlements'],
  'src/server/programs/files.ts': ['Entitlements'],
  'src/server/programs/links.ts': ['Entitlements'],
  'src/server/programs/move.ts': ['tenancy tables'],
  'src/server/programs/scenes.ts': ['Entitlements'],
  'src/server/programs/shareLinks.ts': ['Entitlements', 'tenancy tables'],
  'src/server/programs/shared.ts': ['tenancy tables'],
  'src/server/programs/trash.ts': ['Entitlements', 'defaultPlan'],
  'src/server/programs/uploads.ts': ['Entitlements'],
}

const tenancyOf = (file: string): ReadonlyArray<string> => {
  const kinds = new Set<string>()
  visit(parse(file), (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && !node.importClause?.isTypeOnly) {
      const specifier = node.moduleSpecifier.text
      if (/\/services\/Entitlements$/.test(specifier)) kinds.add('Entitlements')
      if (/\/services\/Billing$/.test(specifier)) kinds.add('Billing')
    }
    if (ts.isImportSpecifier(node) && (node.propertyName ?? node.name).text === 'defaultPlan') kinds.add('defaultPlan')
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'schema' && /^(member|organization|invitation)$/.test(node.name.text)) {
      kinds.add('tenancy tables')
    }
    if ((ts.isTemplateLiteralToken(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /\b(FROM|JOIN)\s+(member|organization|invitation)\b/i.test(node.text)) {
      kinds.add('tenancy tables')
    }
  })
  return [...kinds].sort()
}

describe('core layering', () => {
  it('core programs exist (the list is current)', () => {
    expect(CORE.filter((file) => !ALL.includes(join(ROOT, file)))).toEqual([])
  })

  it('core programs use no tenancy tables, plans, Billing or Entitlements beyond the shrinking A-F3 allowlist', () => {
    const extra: Array<string> = []
    const fixed: Array<string> = []
    for (const file of CORE) {
      const found = tenancyOf(join(ROOT, file))
      const allowed = ALLOWED[file] ?? []
      for (const kind of found) if (!allowed.includes(kind)) extra.push(`${file} uses ${kind}`)
      for (const kind of allowed) if (!found.includes(kind)) fixed.push(`${file} no longer uses ${kind}: remove it from ALLOWED`)
    }
    expect(extra).toEqual([])
    expect(fixed).toEqual([])
  })
})
