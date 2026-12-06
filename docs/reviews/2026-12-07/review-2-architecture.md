# Review 2: architecture, conventions, tests, lint (branch `rewrite`, read-only)

Scope: src/server (services, programs, http), src/shared, the client API layer, scripts, tests. Lens: CLAUDE.md Effect conventions, domain layering, pstack principles (type-system discipline, model the domain, test behavior, subtract first, reader load, encode lessons in structure).

Method: I read the code and grepped it. I also ran a TypeScript-AST counter over every non-generated `.ts/.tsx` file in `src/` and `scripts/` to get the violation counts per rule. Nothing in the repo was edited.

## Summary

The server holds the CLAUDE.md rules well. In non-test server code the AST scan found 0 `try`, 0 `throw`, 0 `any` and 0 `process.env`. `STATUS` covers every error tag, so a new tag fails type checking. Tests share one in-memory `programLayer` with a fixed `T0` and TestClock. Several structure tests already exist: `routes.test.ts` (generated route coverage), `styles.test.ts` (design tokens to Tailwind) and `stagingGuard.test.ts`.

The weak points are elsewhere:
1. **The HTTP contract between client and server has no types.**
2. **Core programs reach into tenancy tables.**
3. **Some domain values are strings, and some lists of values are copied in several places.**
4. **Client data loading is hand-written about 20 times.**
5. **There is no linter.** 8 `eslint-disable` comments refer to rules that never run.

Severity: **High** = a correctness or drift risk that grows with every feature. **Medium** = a real defect or a layering break. **Low/Nit** = hygiene.

---

## Findings

### F1. High · CONFIRMED: the client↔server API contract has no types
- `src/server/http/app.ts:100` and `src/server/http/cms.ts:128` both use `const operations: Readonly<Record<string, Operation>>`, and `Operation.run` returns `Effect<Result>` where `Result.data: unknown` (app.ts:68-76). The output type of every program is lost here.
- On the client, `makeCall` has the type `<T>(operation: string, body?) => Promise<AppResult<T>>` and does `json['data'] as T` (`src/app/api.ts:37`, `src/admin/api.ts:43`, `src/app/share/api.ts:51`). That is 37 `call<T>(...)` sites, and each one picks its own `T`, often inline: `call<{ fileId: string; name: string }>('renameFile', …)` (FileDialogs.tsx:40).
- Wire types are written twice, once on each side: `ShareLinkSummary` in `src/server/programs/links.ts:21` and `src/app/files/types.ts:11`; `UploadTicket` in `src/server/programs/uploads.ts:32` and `src/app/files/types.ts:21`. The dev fixtures (`src/app/files/fixtureFiles.ts`, `src/admin/fixture.ts`) are typed against the client copies, so they can drift too.
- **Why it matters:** a misspelled operation name compiles and returns 404 at runtime. Renaming a field in a program compiles on both sides and breaks the UI.
- **Fix:** build `operations` as `const operations = { … } satisfies Record<string, Operation>` and let `op()` keep `run`'s result type. Then export `type AppApi = { [K in keyof typeof operations]: { input: …; output: … } }`. The client imports it with `import type { AppApi } from '#/server/http/app'`. Under `verbatimModuleSyntax` that import is erased, so no server code ships. Type `call` as `<K extends keyof AppApi>(op: K, body: AppApi[K]['input']) => Promise<AppResult<AppApi[K]['output']>>`. After that, delete the client copies in `app/files/types.ts`. Do the same for the cms and share APIs.
- **Deterministic check:** the compiler itself. Add `consistent-type-assertions` (F-lint) so `json['data'] as T` stays the only cast, in a single place.

### F2. Medium · CONFIRMED: no linter, and suppression comments for rules that never run
- `pnpm check` runs migrations, tsc and vitest. Nothing lints. Even so, the code carries `// eslint-disable-next-line react-hooks/exhaustive-deps` at `Viewer.client.tsx:357`, `useScene.ts:219`, `FilesPage.tsx:95`, `FolderView.tsx:50`, `AccessPanel.tsx:71` and `FileDetailPage.tsx:304`, plus `no-control-regex` at `shared/fileTypes.ts:55`.
- Each of these hides a real hook-dependency decision behind a rule nobody checks. Any new missing dependency goes unnoticed.
- Every CLAUDE.md rule in "Effect conventions" and "UI non-negotiables" is enforced only by reviewers today.
- **Fix:** see the lint proposal at the end.

### F3. Medium · CONFIRMED: core programs know about tenancy and plans
CLAUDE.md says core (files, viewer, sharing, comments) "knows only `workspaceId` and a permission result". In the code:
- `programs/comments.ts:17-26` runs raw SQL against `member m … m.role IN ('owner','admin','member','commenter')` and keeps its own copy of the internal-role list.
  - The same list also lives in `programs/shared.ts:51` (`internalRoles`, which nothing uses) and in `permissions.ts` (`roleCap`).
  - The comment there says "Must match permissions.ts". A test pins that, but the list itself is copied three times.
- `programs/move.ts:25-27` joins `file_access` with `member` to count guest and member grants.
- `programs/trash.ts:9,258` imports `defaultPlan` from Entitlements and reads `defaultPlan.trashRetentionDays`. Core is reading plan data directly.
- **Root cause:** `Db.use` hands every program the whole Drizzle database (`services/Db.ts:17`), so any program can touch any table.
- **Fix:**
  - Move the membership queries into a tenancy-owned module, for example `programs/tenancy/membership.ts` exporting `internalMemberSql(workspaceId, userIdColumn)` and `grantCountsByRole(fileId)`. Core calls those helpers.
  - Generate the SQL role list from the one `WorkspaceRole` source.
  - Give `Entitlements` a `shortestTrashRetentionDays()` (or similar) method so `trash.ts` stops importing `defaultPlan`.
- **Deterministic check:** add a `no-restricted-syntax` rule scoped to the core program files that bans `schema.member`, `schema.organization` and `schema.invitation`, plus the raw-SQL string `FROM member`. Add `no-restricted-imports` banning `defaultPlan` outside `Entitlements.ts` and tests. Current violations: about 7 member references in core files, 1 `defaultPlan` import.

### F4. Medium · CONFIRMED: permission inputs use plain strings
- `permissions.ts:37,47,59,75,81,94,96,97` declare `role: string` and `level: string`.
- `rank()` and `roleCap()` (permissions.ts:149-168) end in `default: return 0`. A typo (`'downlaod'`) or a new role fails closed silently as `ROLE_LIMIT`, and the compiler says nothing.
- `WorkspaceRole` and `AccessLevel` are already defined on lines 1-2 but go unused in these fields.
- **Fix:** parse D1 strings once where rows are loaded (`loadProject`, `loadFile`, `fileGrantOf`, `requireMembership`) into `WorkspaceRole | 'unknown'` and `AccessLevel | 'unknown'` with `Schema.Literals`. Then make `rank` and `roleCap` total switches with `const _: never = x`. Unknown values still fail closed, but now that is written down explicitly.
- **Deterministic check:** `@typescript-eslint/switch-exhaustiveness-check`.

### F5. Medium · CONFIRMED: the same value list defined in several places
- **Two `Locale` types:** `src/i18n/locales.ts:1` (`LOCALES`) and `src/server/emails/auth.ts:7` (`locales`). `http/app.ts:2` imports `Locale` from the email module.
- **13 copies of `(X as ReadonlyArray<string>).includes(v)`.** Three of them are separate locale guards: `routes/sitemaps/{$locale}[.]xml.ts:4`, `admin/routes.ts:23`, `server/http/contact.ts:33`. Others are in `Auth.live.ts:76`, `derivative.ts:55`, `contact/result.ts:13`, `legalTypes.ts:14`, `marketingRoutes.ts:40` and `pages.ts:35`.
- **Three email regexes with different rules:**
  - `auth/validation.ts:6`: no whitespace allowed.
  - `http/app.ts:41`: surrounding whitespace allowed.
  - `AppConfig.live.ts:11`: also bans `<>`.
- `auth/validation.ts:8` says "Same rules as the server's DisplayName". The two are kept in sync by a comment only.
- **Fix:**
  - Add one `isOneOf(list)(value): value is T` guard in `src/shared` (no Effect). On the server, use `Schema.Literals(LOCALES)`.
  - Delete the `locales` copy in `emails/auth.ts`.
  - Put the validation constants (lengths, regexes) in `src/shared/validation.ts`, import them into the server Schemas, and add one test that feeds the same sample inputs through the client validator and the server Schema.
- **Deterministic check:** a lint selector for `CallExpression[callee.property.name='includes'] > TSAsExpression.callee.object`. Current violations: 13.

### F6. Medium · CONFIRMED: DB JSON and records are cast instead of decoded
- `programs/cms/posts.ts:296-297`: `JSON.parse(r.live) as Array<Locale>`. Also `cms/blog.ts:261`: `JSON.parse(row.alternates) as ReadonlyArray<[Locale, string]>`. D1 output is a boundary too (type-system discipline: "database rows go through a parse function").
- `posts.ts:799,843` call `state.translations.get(l) as TranslationRow` after a `.has(l)` check. The `get` result should be checked directly.
- `{} as Record<Locale, …>` appears at `posts.ts:214,298`. `Object.fromEntries(…) as Record<…>` appears at `cms/settings.ts:121` and `cms/pagesPublic.ts:34`. Each cast lies until every locale key has been filled in.
- **Fix:**
  - Decode the JSON with `Schema.fromJsonString(Schema.Array(LocaleSchema))`.
  - Use `const row = map.get(l); if (row && isLive(row))` instead of has-then-cast.
  - Add one helper `byLocale<T>(f: (l: Locale) => T): Record<Locale, T>` that maps over `LOCALES`, so the cast exists in a single place.
- **Deterministic check:** `consistent-type-assertions` with `assertionStyle: 'never'` (`as const` is still allowed). Current non-const `as` count: server 42, client 114, scripts 20 (tests exempt, 251). Also ban `JSON.parse` in `src/server` outside `http/body.ts` (5 today, 3 of them real violations).

### F7. Medium · CONFIRMED (structure) / PLAUSIBLE (race): client data loading is hand-written, with one large page component
- `src/app/useLoad.ts` handles loading correctly: a generation counter, `Unauthenticated` → `expire()`, and states as a union. Only 3 pages use it (Activity, Project, Projects).
- About 20 other screens repeat `useState({status:'loading'}) + useCallback(load) + useEffect(load)` by hand. That list includes `FileDetailPage`, `AccessPanel`, `TrashPage`, `SharedPage`, `InvitePage`, `ShareDialog` and every admin page.
- **Race (PLAUSIBLE):** `FileDetailPage.tsx:229-234` `load` has no stale-response guard. Going quickly from `/app/files/A` to `/app/files/B` can let A's late response overwrite B's state. `useLoad` exists to prevent exactly this.
- `FileDetailPage.tsx` is 1,198 lines, with 15 `useState`, 14 `useEffect`, 7 `useRef` and 3 render-phase `setState` patterns (`held`, `pinsFor`, studio `reset`). It is the largest reader-load hotspot in the repo.
- Two values must stay in sync at `FileDetailPage.tsx:712` vs `1084-1087`: `offering` (a boolean) and `match!` (a non-null assertion).
- **Fix:**
  - Route every read through `useLoad`, or a typed successor keyed by `AppApi` (see F1), and delete the hand-written loaders.
  - Split `FileDetailPage` into a data hook (`useFileDetail`), a studio shell and the side panels.
  - Replace the boolean with `const offer = cond ? match : null`.
- **Deterministic check:**
  - `max-lines: 500` for non-test files, with an allowlist (`db/schema.ts`). 14 files are over the limit today: 12 client, 2 server (`posts.ts` 877, `schema.ts` 978).
  - A selector banning `CallExpression[callee.name='call']` inside a `useEffect` or `useCallback` callback outside `src/app/use*.ts`. Estimate: about 25.

### F8. Medium · PLAUSIBLE: some UI tests are pinned to module layout
- `src/viewer/Viewer.test.tsx` mocks `./pipeline`, `./scene/loadGlb`, `./scene/build` and `./scene/createScene`, then asserts 27 call counts and call arguments on them.
- Moving `download` into another module breaks the test even though behavior is unchanged. That fails the "change internals" half of principle-test-behavior.
- Across the repo, 16 `vi.mock('./…')` calls on relative internal modules sit in 8 test files.
- `src/app/files/UploadProvider.derive.test.tsx:130` waits on a real `setTimeout(resolve, 50)`, which can be flaky on a slow CI.
- `Auth.test.ts:144,354,379,397,422` compute expiries from `Date.now()`. This is acceptable because better-auth reads the wall clock, but those tests depend on the machine's time.
- **Fix:**
  - Inject the viewer pipeline as a prop or context seam, as `api.ts` already does with `fetcher`. Assert observable effects: requests made, rendered state, `onDerivative` payloads.
  - Replace the sleep with `vi.useFakeTimers()` or `waitFor` on an observable.
- **Deterministic check:** a lint selector banning `vi.mock` with a relative specifier (`CallExpression[callee.object.name='vi'][callee.property.name='mock'][arguments.0.value=/^\./]`), with an allowlist for real I/O boundaries such as workers and WebGL. Violations: 16.

### F9. Low · CONFIRMED: dead code
- `src/components/marketing/siteInfo.ts`: `loadSite` is not imported anywhere, and it is the only user of `loadSiteInfo` (`server/http/entry.cms.ts:33-38`). Both can go.
- `programs/shared.ts:51` `internalRoles` and `:319` `pendingInvitation`: never used.
- `components/ui/Tooltip.tsx:5` `TooltipProvider` and `shared/contact.ts:11` `ContactField`: never used.
- 345 exported symbols are used only inside their own file, which widens the visible API for no reason.
- **Fix:** delete them (subtract before you add). **Deterministic check:** `knip` in `pnpm check`.

### F10. Low · CONFIRMED: two names for the same functions
- `programs/shared.ts:57-58` define `toDate = fromUnixSeconds` and `toSeconds = toUnixSeconds`. Both names of each pair are in use: 84 vs 41 references, and 60 vs 46.
- **Fix:** keep the `time.ts` names, migrate the callers, delete the aliases (migrate callers, then delete the legacy API).
- **Deterministic check:** `no-restricted-imports` with `importNames: ['toDate', 'toSeconds']`.

### F11. Low · CONFIRMED: catch-all helper modules
- `programs/shared.ts` (321 lines, about 30 exports) mixes IDs/ULIDs, time, membership, `authorize`, `runBatch`, activity writes, row loaders and invitation predicates. Every program imports it.
- `services/` also holds files that are not services: `accountStatus.ts`, `authOptions.ts`, `googleProfile.ts`, `loginPassword.ts`, `r2Presign.ts`, `rateLimitWindow.ts`, `sessionCookie.ts`.
- Test layers have inconsistent names: `test`, `memory`, `fixed`, `inline`.
- **Fix:** split `shared.ts` by owner (`ids.ts`, `authorize.ts`, `loaders.ts`, `activity.ts`). Move the auth helpers to `services/auth/`. Use one name for test layers, for example `memory`.
- **Deterministic check:** a small structure test that every `services/X.ts` exports a `Context.Service` and a `memory` layer.

### F12. Low · CONFIRMED: Effect idioms
- 42 server functions are `(...) => Effect.gen(function* …)` (for example `shareCrypto.ts:190`, `derivatives.ts:196`, `uploads.ts:338`, `contact.ts:73`). `node_modules/effect/AGENTS.md` says to prefer `Effect.fn` / `Effect.fnUntraced` and to avoid functions that only wrap `Effect.gen`. The codebase already has 215 `Effect.fn` uses, so the style is mixed.
- 5 catch-alls of the form `Effect.catch(() => …)` (`Auth.live.ts:52`, `invitationMail.ts:45`, `googleProfile.ts:64`, `AppConfig.live.ts:109`, `cms/assets.ts:318`). Two of them log a hard-coded `error: 'EmailError'`. If another error type ever joins that channel, it gets swallowed and logged under the wrong tag.
- **Fix:** use `Effect.catchTag('EmailError', …)` so a new error type fails type checking. Convert the wrappers with a codemod.
- **Deterministic check:** two selectors. `ArrowFunctionExpression > CallExpression.body[callee.object.name='Effect'][callee.property.name='gen']` finds 42 in server code (117 in tests, which are exempt). `CallExpression[callee.object.name='Effect'][callee.property.name='catch'] > ArrowFunctionExpression[params.length=0]` finds 5.

### F13. Low · CONFIRMED: script hygiene
- The 9 `scripts/shoot-*.cjs` files `require('/Users/ferhat/jobspy-scraper/apply-agent/node_modules/playwright-core')`. That is an absolute path into another project. Only one file accepts a `PLAYWRIGHT` environment override.
- These files are untyped CommonJS outside `tsconfig` (which only includes `scripts/**/*.ts`), and their scaffolding is nearly identical.
- `docs/00-refactor-plan.md §2` lists Playwright Core 1.62 as part of the stack, but it is not a devDependency.
- The rest of the scripts are fine: the `.sh` verifiers use `set -euo pipefail` and refuse non-staging hosts, and `staging.ts` is guarded and tested.
- **Fix:** add `playwright-core` as a devDependency and merge the 9 scripts into one `scripts/shoot.ts` with a screen list per area.
- **Deterministic check:** a grep test that fails on `/Users/` anywhere in `scripts/` or `src/`. Violations: 9.

### F14. Low · CONFIRMED: route boilerplate repeated 22 times
- 22 route files repeat `Promise.all([import('cloudflare:workers'), import('#/server/http/entry.X')])`, each with the same comment. It is correct, but each new endpoint copies it.
- **Fix:** add one `serverRoute(() => import('#/server/http/entry.files'), (m, env, waitUntil, request) => …)` helper in `src/routes/-server.ts`. The literal `import()` strings must stay at the call site so the bundler can see them.
- **Deterministic check:** the lint rule banning static `#/server` imports in `src/routes/**` (0 today) keeps the pattern safe.

### F15. Nit · PLAUSIBLE: comment rot from doc references
- The code holds 482 `docs/NN §x.y` references and 245 decision IDs (D/K/B). For 9 of the 112 unique section references I found no matching heading in the doc: `08 §4.3`, `08 §4.4`, `08 §4.5`, `03 §2.17`, and a few with a trailing dot such as `09 §2.3.`.
- Comments make up about 15% of non-test server lines. Many explain why, which is fine. The doc references will rot as the docs get renumbered.
- **Deterministic check:** a vitest that extracts `docs/(\d+) §([\d.]+)` and requires a heading in that file. This needs one normalization pass first.

### F16. Nit · CONFIRMED: small type holes
- `auth/forms.tsx:90-91,194-196` run each validator twice and then use `!` (`validateEmail(email) ? { email: validateEmail(email)! } : {}`). Call it once and store the result.
- `useParams({ strict: false }) as { id: string }` and `useSearch(...) as FileSearch` at `FileDetailPage.tsx:210-211` and `ProjectPage.tsx:122`. Use `Route.useParams()` or `useParams({ from: '/app/files/$id' })` for typed params.
- `http/files.ts:56`: `delivery.body as BodyInit` is a lib-type mismatch and harmless. Keep it, but put it in one helper.
- Non-null `!` counts: client 56 (most in `viewer/worker/formats/*` index loops under `noUncheckedIndexedAccess`, which is acceptable in hot loops), server 2, tests 230.

### F17. Nit: CLAUDE.md drift
- CLAUDE.md applies "Effect conventions (server **and build code**)", but `scripts/*.ts` are plain Node scripts (`process.exit`, `spawnSync`, `JSON.parse … as`). Either narrow the rule to `src/server/**` or plan to port the scripts. The lint config below scopes the Effect rules to `src/server`.
- There are no inline styles in TSX at all (0 `style=`), which is stricter than CLAUDE.md requires (the vtk canvas is exempt). The lint rule can lock that in.

---

## Top 10 (by value)

1. **F1:** derive a typed `AppApi` / `CmsApi` from the server `operations` tables and delete the duplicated client wire types.
2. **F2 + lint:** add ESLint (config below) to `pnpm check`, so the 8 existing suppressions refer to rules that actually run.
3. **F3:** take tenancy SQL and `defaultPlan` out of core programs, and fence them off with lint.
4. **F7:** use one loader hook everywhere (fixes the stale-response race) and split `FileDetailPage.tsx`.
5. **F4:** make permission roles and levels unions, parsed once from D1, with exhaustive switches.
6. **F5:** one `Locale`, one `isOneOf`, one set of shared validation constants, plus a test that the client and server validators agree.
7. **F6:** decode JSON stored in D1 with Schema, and remove the `{} as Record<Locale,…>` / has-then-cast patterns.
8. **F8:** replace `vi.mock('./internal')` in the viewer tests with injected seams, and remove the real sleep.
9. **F9 + F10 + F11:** delete dead exports and aliases, and split `programs/shared.ts`. Add `knip`.
10. **F12 + F13:** `Effect.fn` codemod and `catchTag` instead of catch-alls. Make the screenshot scripts portable (devDependency, one TypeScript script).

---

## Lint proposal

**Recommendation: ESLint 9 flat config with `typescript-eslint` (typed rules) and `eslint-plugin-react-hooks`.**
- oxlint has no `no-restricted-syntax`. Its JS-plugin support is still experimental, and half of the CLAUDE.md rules below are AST selectors.
- The typed rules (`switch-exhaustiveness-check`, `no-floating-promises`, `no-unnecessary-type-assertion`) need type information.
- The repo is about 88k lines, so ESLint's speed is acceptable.
- oxlint can be added in front later for editor speed, but that is optional.
- Add `"lint": "eslint ."` and change `check` to run `check:migrations`, then `typecheck`, then `lint`, then `test`.

ESLint does not merge a rule that two blocks both set: the later block's `no-restricted-syntax` / `no-restricted-imports` config replaces the earlier one. So build the selector arrays in JS and spread them into each block.

```js
// eslint.config.js (sketch)
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

const TESTS = ['**/*.test.{ts,tsx}', 'src/server/testing/**', '**/fixture*.ts', 'src/app/files/testApp.tsx', 'scripts/fixtures/**']
const CLIENT = ['src/app/**', 'src/admin/**', 'src/auth/**', 'src/components/**', 'src/viewer/**', 'src/i18n/**', 'src/shared/**', 'src/routes/**']
const CORE = ['src/server/programs/{files,comments,links,shareLinks,shared,sharedFiles,versions,trash,uploads,move,scenes,delivery,derivatives,fileContext,activity}.ts']
const EFFECT_FREE = ['src/server/services/EdgeCache.ts', 'src/server/services/D1Health.ts', 'src/server/durable/**', 'src/server.ts']

const serverSyntax = [
  { selector: 'TryStatement', message: 'Effect.try / Effect.tryPromise with a tagged error (CLAUDE.md).' },
  { selector: 'ThrowStatement', message: 'Fail with a tagged error from errors.ts.' },
  { selector: "CallExpression[callee.property.name='transaction']", message: 'D1 has no interactive transactions: db.batch([...]).' },
  { selector: "MemberExpression[object.name='process'][property.name='env']", message: 'Config via AppConfig.' },
  { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: 'Clock / nowSeconds (TestClock in tests).' },
  { selector: "CallExpression[callee.name='JSON'], CallExpression[callee.object.name='JSON'][callee.property.name='parse']", message: 'Decode with Schema.fromJsonString.' },
  { selector: "CallExpression[callee.object.name='Effect'][callee.property.name='catch'] > ArrowFunctionExpression[params.length=0]", message: 'Name what you swallow: Effect.catchTag.' },
  { selector: "ArrowFunctionExpression > CallExpression.body[callee.object.name='Effect'][callee.property.name='gen']", message: 'Use Effect.fn / Effect.fnUntraced.' },
]
const clientSyntax = [
  { selector: "ImportExpression[source.value=/^(effect|drizzle-orm)/]", message: 'effect/drizzle never reach the browser or the route chunk.' },
  { selector: "JSXAttribute[name.name='style']", message: 'No inline styles (CLAUDE.md); vtk canvas sizing is exempt in src/viewer.' },
  { selector: "CallExpression[callee.property.name='includes'] > TSAsExpression.callee.object", message: 'Use isOneOf(list) from src/shared.' },
]

export default tseslint.config(
  { ignores: ['legacy/**', 'dist/**', 'dist-production/**', 'design/**', 'bench/**', 'src/routeTree.gen.ts', 'scripts/*.cjs', 'drizzle/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.base],
    languageOptions: { parserOptions: { projectService: true } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }], // `as const` stays allowed
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: false }],
      '@typescript-eslint/no-floating-promises': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'max-lines': ['error', { max: 500, skipBlankLines: true, skipComments: true }],
      'no-console': 'error',
      'no-restricted-syntax': ['error', { selector: "Literal[value=/^\\/Users\\//]", message: 'No absolute home paths.' }],
    },
  },
  { files: ['src/server/**/*.ts', 'src/server.ts'], ignores: [...TESTS, ...EFFECT_FREE], rules: {
    'no-restricted-syntax': ['error', ...serverSyntax],
    '@typescript-eslint/no-restricted-imports': ['error', { patterns: [
      { regex: '^#/(app|admin|auth|components|viewer)/', message: 'Server never imports UI.' },
    ], paths: [{ name: '../services/Entitlements', importNames: ['defaultPlan'], message: 'Limits only through Entitlements.limits.' },
               { name: './shared', importNames: ['toDate', 'toSeconds'], message: 'Use fromUnixSeconds / toUnixSeconds.' }] }],
  } },
  { files: CORE, ignores: TESTS, rules: {
    'no-restricted-syntax': ['error', ...serverSyntax,
      { selector: "MemberExpression[object.name='schema'][property.name=/^(member|organization|invitation)$/]", message: 'Core knows only workspaceId + a permission result; use tenancy/membership.ts.' },
      { selector: "TemplateElement[value.raw=/\\bFROM member\\b|JOIN member\\b/]", message: 'Tenancy SQL lives in tenancy/membership.ts.' }],
  } },
  { files: CLIENT, ignores: TESTS, rules: {
    'no-restricted-syntax': ['error', ...clientSyntax],
    '@typescript-eslint/no-restricted-imports': ['error', { patterns: [
      { regex: '^(effect|drizzle-orm|better-auth|aws4fetch)(/|$)', message: 'Server-only package.' },
      { regex: '^(#/server/|(\\.\\./)+server/)', allowTypeImports: true, message: 'Load server code with dynamic import() in a route handler.' },
      { regex: '^cloudflare:workers$', message: 'Dynamic import only, inside a server handler.' },
    ] }],
  } },
  { files: ['src/viewer/**/*.tsx'], rules: { 'no-restricted-syntax': ['error', ...clientSyntax.filter((s) => !s.selector.includes('style'))] } },
  { files: TESTS, rules: {
    '@typescript-eslint/no-non-null-assertion': 'off',
    '@typescript-eslint/consistent-type-assertions': 'off',
    'max-lines': 'off',
    'no-restricted-syntax': ['error', { selector: "CallExpression[callee.object.name='vi'][callee.property.name='mock'][arguments.0.value=/^\\./]", message: 'Inject a seam instead of mocking an internal module.' }],
  } },
  { files: ['scripts/**/*.ts'], rules: { 'no-console': 'off' } },
)
```

### Rules ordered by value, with current violation counts (from the AST scan)

| # | Rule | Enforces | Violations today |
|---|---|---|---|
| 1 | `no-restricted-imports` (client: effect, drizzle, better-auth, server, cloudflare:workers; type imports allowed) + `ImportExpression` selector | "Never import effect from code that reaches the browser"; routes use only dynamic server imports | **0** (it guards an invariant that holds today) |
| 2 | `react-hooks/exhaustive-deps` + `rules-of-hooks` | the 7 suppressions that refer to rules that never run | **≥7 suppressed**; unsuppressed count unknown until the first run |
| 3 | core-layering selectors (`schema.member`, `FROM/JOIN member`, `defaultPlan` import) | "Core knows only workspaceId + permission" | **~8** (comments.ts ×5, move.ts ×2, trash.ts ×1) |
| 4 | `@typescript-eslint/switch-exhaustiveness-check` | exhaustive variants (F4) | unknown; likely low tens (`rank`/`roleCap` and the cms switches) |
| 5 | `consistent-type-assertions: never` (non-test) | "Cast only after validation" | **server 42, client 114, scripts 20**, double-casts 5 (start as a warning, burn down per area) |
| 6 | server `TryStatement` / `ThrowStatement` / `.transaction()` / `process.env` | CLAUDE.md Effect conventions | **0 / 0 / 0 / 0** (guards an invariant that holds today) |
| 7 | server `JSON.parse` + `Date.now` selectors | Schema at the D1 boundary, Clock | JSON.parse **5** (2 allowed: body.ts, googleProfile), Date.now **5** (RateLimiter DO and better-auth callbacks: exempt) |
| 8 | `no-non-null-assertion` (non-test) | type-system discipline | **client 56, server 2** (exempt `viewer/worker/formats/**` hot loops: about 20) |
| 9 | `max-lines: 500` (non-test) | reader load | **14** (allowlist `db/schema.ts`) |
| 10 | `Effect.catch(() => …)` selector | named error recovery | **5** |
| 11 | arrow `=> Effect.gen` selector | Effect.fn idiom | **42** (codemod) |
| 12 | `vi.mock('./…')` selector in tests | test behavior, not implementation | **16** in 8 files |
| 13 | `includes`-cast selector → `isOneOf` | one source of truth for value lists | **13** |
| 14 | `no-explicit-any` | CLAUDE.md "No any" | **0** |
| 15 | JSX `style` selector (viewer exempt) | CLAUDE.md no inline styles | **0** |
| 16 | `/Users/` literal | portable scripts | **9** (shoot-*.cjs, once they become .ts) |
| 17 | `no-floating-promises` | no stray promises | unknown; the client already writes `void` consistently, so likely low |
| 18 | `no-console` (src) | structured logs only | **3**, all deliberate (`server.ts` edge log, D1Health, better-auth logger), so disable inline in exempt files |

### Checks that are not lint rules (put them in `pnpm check`)
1. **Typed API contract** (F1). The compiler enforces it. This is the highest-value item and needs no new tool.
2. **`knip`** for dead files and exports. Today: `siteInfo.ts`, `loadSiteInfo`, `internalRoles`, `pendingInvitation`, `TooltipProvider`, `ContactField`, and 345 exports used only in their own file.
3. **Post-build client bundle scan.** Extend `scripts/checkMarketingJs.ts` (or a sibling script) to fail if `dist/client/assets/*.js` contains Effect or Drizzle markers. This backs up rule #1 against a transitive import the lint rule cannot see.
4. **Validator equivalence test.** One table of sample emails and names goes through `src/auth/validation.ts` and the server Schemas, and the results must match (F5).
5. **Doc-reference test.** Each `docs/NN §x.y` in `src/` must resolve to a heading (F15). 9 references are dangling today.
6. **Services structure test.** Each `services/<X>.ts` that defines a `Context.Service` exports a `memory` layer. Each `programs/**/*.ts` has a test that imports it, or is on an explicit allowlist. Today `audit.ts` and `invitationMail.ts` have no direct test.
