// ESLint 9 flat config (docs/reviews/2026-12-07/review-2-architecture.md, "Lint proposal").
// Rules that hold today are errors. Burn-down rules (many violations today) are warnings, each selector group under
// its own `vizcad/*` name so it has its own count; flip one to 'error' once its count reaches 0.
// ESLint does not merge `no-restricted-syntax` across blocks (the later block replaces the earlier one), so every
// selector group is a separate rule name and each block lists exactly the groups it wants.
import { builtinRules } from 'eslint/use-at-your-own-risk'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

const restrictedSyntax = builtinRules.get('no-restricted-syntax')

const TESTS = [
  '**/*.test.{ts,tsx}',
  'src/server/testing/**',
  '**/fixture*.ts',
  'src/app/files/testApp.tsx',
  'src/app/files/routerMock.tsx',
  'src/components/ui/test-utils.ts',
  'src/test/**',
  'scripts/fixtures/**',
]
const SERVER = ['src/server/**', 'src/server.ts']
// Deliberately Effect-free (CLAUDE.md): the health check, the edge-cache hit path and the RateLimiter Durable Object.
const EFFECT_FREE = ['src/server/services/EdgeCache.ts', 'src/server/services/D1Health.ts', 'src/server/durable/**', 'src/server.ts']
// Core knows only workspaceId and a permission result (CLAUDE.md "Domain layering").
const CORE = [
  'src/server/programs/{files,comments,links,shareLinks,sharedFiles,versions,trash,uploads,move,scenes,delivery,derivatives,fileContext,activity,ids,authorize,batch,loaders}.ts',
]

/** One `no-restricted-syntax` alias per selector group, so each group has its own severity and count. */
const syntaxRules = {
  // Errors: invariants that hold today.
  'server-effect': [
    { selector: 'TryStatement', message: 'Use Effect.try / Effect.tryPromise with a tagged error (CLAUDE.md).' },
    { selector: 'ThrowStatement', message: 'Fail with a tagged error from errors.ts (CLAUDE.md).' },
    { selector: "CallExpression[callee.property.name='transaction']", message: 'D1 has no interactive transactions: use db.batch([...]).' },
    { selector: "MemberExpression[object.name='process'][property.name='env']", message: 'Config via the AppConfig service (CLAUDE.md).' },
    { selector: "ImportSpecifier[imported.name=/^(toDate|toSeconds)$/]", message: 'Use fromUnixSeconds / toUnixSeconds from time.ts (A-F10).' },
  ],
  'client-dynamic-import': [
    { selector: 'ImportExpression[source.value=/^(effect|drizzle-orm|better-auth|aws4fetch)(\\/|$)|^@effect\\//]', message: 'Server-only packages never reach the browser or a route chunk; import #/server/http/entry.* instead.' },
  ],
  'no-inline-style': [{ selector: "JSXAttribute[name.name='style']", message: 'No inline styles (CLAUDE.md); vtk/three canvas sizing in src/viewer is exempt.' }],
  // Warnings: burn-down (counts in docs/reviews/2026-12-07/README.md, Dalga B).
  'effect-gen-arrow': [
    { selector: "ArrowFunctionExpression > CallExpression.body[callee.object.name='Effect'][callee.property.name='gen']", message: 'Use Effect.fn / Effect.fnUntraced.' },
  ],
  'effect-catch-all': [
    { selector: "CallExpression[callee.object.name='Effect'][callee.property.name='catch'] > ArrowFunctionExpression[params.length=0]", message: 'Name what you swallow: Effect.catchTag.' },
  ],
  'server-json-parse': [{ selector: "CallExpression[callee.object.name='JSON'][callee.property.name='parse']", message: 'Decode with Schema.fromJsonString.' }],
  'server-date-now': [{ selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: 'Use Clock (TestClock in tests).' }],
  'core-layering': [
    { selector: "MemberExpression[object.name='schema'][property.name=/^(member|organization|invitation)$/]", message: 'Core knows only workspaceId + a permission result (A-F3).' },
    { selector: 'TemplateElement[value.raw=/\\b(FROM|JOIN)\\s+(member|organization|invitation)\\b/i]', message: 'Tenancy SQL belongs in a tenancy module (A-F3).' },
    { selector: "ImportSpecifier[imported.name='defaultPlan']", message: 'Plan limits only through the Entitlements service (A-F3).' },
  ],
  'includes-cast': [{ selector: "CallExpression[callee.property.name='includes'][callee.object.type='TSAsExpression']", message: 'Use a type guard over the value list (A-F5).' }],
  'vi-mock-internal': [
    { selector: "CallExpression[callee.object.name='vi'][callee.property.name='mock'][arguments.0.value=/^\\./]", message: 'Inject a seam instead of mocking an internal module.' },
  ],
  'home-path': [{ selector: 'Literal[value=/^\\/Users\\//]', message: 'No absolute home paths.' }],
}
const vizcad = {
  rules: Object.fromEntries(Object.keys(syntaxRules).map((name) => [name, restrictedSyntax])),
}
const syntax = (name, severity) => ({ [`vizcad/${name}`]: [severity, ...syntaxRules[name]] })

const clientImports = {
  patterns: [
    { regex: '^(effect|drizzle-orm|better-auth|aws4fetch)(/|$)|^@effect/', allowTypeImports: true, message: 'Server-only package: never import it from code that reaches the browser.' },
    { regex: '^(#/server|(\\.\\./)+server|\\./server)(\\.ts)?(/|$)', allowTypeImports: true, message: 'Load server code with dynamic import() inside a route server handler.' },
    { regex: '^cloudflare:workers$', allowTypeImports: true, message: 'Dynamic import only, inside a server handler.' },
  ],
}
const serverImports = {
  patterns: [
    { regex: '^(#/|(\\.\\./)+)(app|admin|auth|components|viewer)/', message: 'Server code must not import UI modules (app, admin, auth, components, viewer).' },
  ],
}
const serverEntryImports = {
  patterns: [
    { regex: '^(#/|\\./)(app|admin|auth|components|viewer)/', message: 'Server code must not import UI modules (app, admin, auth, components, viewer).' },
  ],
}

export default tseslint.config(
  {
    ignores: [
      '.claude/**',
      'legacy/**',
      'dist/**',
      'dist-production/**',
      'design/**',
      'bench/**',
      'drizzle/**',
      'public/**',
      '.wrangler/**',
      '.alchemy/**',
      'src/routeTree.gen.ts',
      'worker-configuration.d.ts',
      '**/*.{js,cjs,mjs}',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.base],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    plugins: { vizcad },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
      '@typescript-eslint/no-floating-promises': 'error',
      // Burn-down.
      '@typescript-eslint/consistent-type-assertions': ['warn', { assertionStyle: 'never' }],
      '@typescript-eslint/no-non-null-assertion': 'warn',
      '@typescript-eslint/no-unnecessary-type-assertion': 'warn',
      'max-lines': ['warn', { max: 500, skipBlankLines: true, skipComments: true }],
      ...syntax('home-path', 'warn'),
    },
  },
  { files: ['src/**/*.{ts,tsx}'], rules: { 'no-console': 'error' } },
  // Only client code has hooks; on the server `X.use` is an Effect service accessor, not React's `use`.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: SERVER,
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' },
  },
  {
    files: ['src/**/*.tsx'],
    extends: [jsxA11y.flatConfigs.recommended],
    rules: {
      ...syntax('no-inline-style', 'error'),
      // Radix controls render the real control inside our wrappers.
      'jsx-a11y/label-has-associated-control': ['error', { controlComponents: ['Checkbox', 'Switch'], depth: 3 }],
      // Our <Input autoFocus> appears only in dialogs the user just opened (focus moves into the dialog); raw DOM stays checked.
      'jsx-a11y/no-autofocus': ['error', { ignoreNonDOM: true }],
    },
  },
  { files: ['src/viewer/**/*.tsx'], rules: { 'vizcad/no-inline-style': 'off' } },
  {
    files: SERVER,
    ignores: [...TESTS, ...EFFECT_FREE],
    rules: {
      ...syntax('server-effect', 'error'),
      ...syntax('effect-gen-arrow', 'error'),
      ...syntax('effect-catch-all', 'error'),
      ...syntax('server-json-parse', 'error'),
      ...syntax('server-date-now', 'error'),
    },
  },
  { files: CORE, ignores: TESTS, rules: syntax('core-layering', 'error') },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: SERVER,
    rules: {
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [...SERVER, ...TESTS],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', clientImports],
      '@typescript-eslint/no-non-null-assertion': 'error',
      ...syntax('client-dynamic-import', 'error'),
      ...syntax('includes-cast', 'error'),
    },
  },
  // Hot typed-array index loops under noUncheckedIndexedAccess (review-2 F16).
  { files: ['src/viewer/worker/formats/**/*.ts'], rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },
  {
    files: ['src/server/**'],
    ignores: TESTS,
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', serverImports],
      ...syntax('includes-cast', 'warn'),
    },
  },
  {
    files: ['src/server.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', serverEntryImports],
      ...syntax('includes-cast', 'warn'),
    },
  },
  {
    files: [...SERVER, 'scripts/**/*.ts'],
    ignores: TESTS,
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'error',
    },
  },
  {
    files: [...SERVER, 'scripts/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
    },
  },
  {
    files: TESTS,
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/consistent-type-assertions': 'off',
      'max-lines': 'off',
      ...syntax('vi-mock-internal', 'warn'),
    },
  },
  {
    files: TESTS,
    ignores: SERVER,
    rules: syntax('vi-mock-internal', 'error'),
  },
)
