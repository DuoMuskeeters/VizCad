# CLAUDE.md

These are the rules for **every coding agent** on this repo (Claude Code, Gemini/Antigravity, Codex, Cursor, …): `AGENTS.md` and `GEMINI.md` are symlinks to this file. Read it completely before your first edit.

VizCad: an organization management panel for B2B and B2C companies, built around CAD files (vtk.js viewer, storage, sharing, collaboration). Live at viz-cad.com with real users. The project is being **rewritten from scratch** on the `rewrite` branch, on the same stack as the ferhat-portfolio project. Read `docs/01-decisions.md` (source of truth) and `docs/00-refactor-plan.md` first. Docs are in Turkish.

During the rewrite the old code is reference only. Port features into the new structure; don't patch the old files.

## Target stack
TanStack Start 1.169 + Router 1.170 on Cloudflare Workers · React 19.2 · TypeScript 6 strict · Vite 8 · Effect 4.1.5 · D1 + Drizzle 0.45 · R2 · Turnstile · Tailwind v4 · pnpm 10 · Vitest 5 + `@effect/vitest`. App-specific: `@kitware/vtk.js`, `occt-import-js` (in a Web Worker), `better-auth` (behind an Effect service), `aws4fetch` (R2 presigned URLs).

## Commands (target)
`pnpm dev` (port 3000) · `pnpm check` (migrations, tsc, ESLint, vitest) · `pnpm build` · `pnpm db:generate` / `pnpm db:migrate:local` / `pnpm db:migrate:staging` · `pnpm cf-typegen`. Deploys happen on push to `main` (Workers Builds). In `wrangler.jsonc` the top level is staging (`vizcad-rewrite`, staging D1/R2); production is `env.production` and is only ever targeted explicitly (`--env production`), with the user's approval.

## Learning more about Effect
Before writing any Effect code, first read `node_modules/effect/AGENTS.md` **completely**, and follow the links in the file when required. For APIs the guide doesn't cover, search `node_modules/effect/src`. Check module stability (`@since`/`@experimental`) before using Effect 4 modules.
Effect 4 API: services are `class X extends Context.Service<X, Shape>()('vizcad/X') {}`; validation `Schema.decodeUnknownEffect`; checks via `Schema.String.check(Schema.isMaxLength(n))`.

## Layout (target)
- `src/routes/`: thin. Decode input, run a program, map errors to HTTP status. Marketing and blog routes are SSR + edge cached (texts come from the admin CMS, so no prerender); purge affected URLs on publish. App routes (`/app`, `/dashboard`, `/file/*`, `/admin/*`) are `noindex`.
- `src/server/`: `errors.ts` (tagged errors), `services/` (Db, Storage, Email, Auth, RateLimit, Turnstile, AppConfig, Cache, Billing, Entitlements; live layers in separate files so tests never import Worker APIs), `programs/` (business logic + `*.test.ts`), `permissions.ts`, `db/schema.ts`.
  - Service files: `X.ts` = `Context.Service` + in-memory/test layer; `X.live.ts` = live layer (bindings, network; `fetch` injectable so it is tested too); `Db.memory.ts` = SQLite in memory via node:sqlite with every migration applied (Node only, never import from Worker code). `services/live.ts` builds live layers from the Worker env; handlers merge only the layers their program needs.
  - `http/`: per-endpoint handlers that take layers (testable with memory layers); `http/entry.app.ts` / `entry.auth.ts` / `entry.cron.ts` wire live layers from the Worker env (built once per isolate, `services/live.ts`; `/api/health` uses `services/D1Health.ts` and loads nothing else; `src/server.ts` and routes load them with dynamic `import()` so the entry chunk stays small; session reads never load the better-auth SDK, only `/api/auth/*` identity requests do); `http/respond.ts` maps every `AppError` to a status (`STATUS` record, exhaustive) and logs only tag, operation and request id (`logFields`), never error payloads. Routes load `#/server/http/entry` with dynamic `import()` so server code never reaches the client; never `import('effect')` in a route (pulls the whole library into the Worker).
  - D1 has no interactive transactions: group writes with `db.batch([...])`, never `db.transaction`.
- `src/viewer/`: vtk.js and occt code, client only (`.client.tsx`, lazy loaded, conversions in a Web Worker).
- `src/components/`: plain React. `src/i18n/`: 5 locales (`en`, `tr`, `de`, `es`, `fr`); typed text keys with English defaults in code, admin overrides per locale in D1, fallback to English.

## Domain layering (keep it pivot-friendly)
- Core (files, viewer, sharing, comments) knows only `workspaceId` and a permission result, never organizations, plans or billing.
- Tenancy: workspaces via better-auth `organization` plugin. B2B workspace = company with members/roles/invites; B2C = personal workspace. Subscriptions belong to a workspace, not a user.
- Commercial: plan limits (seats, storage, file size) only through the `Entitlements` service; never hard-code limits. Payment provider sits behind `Billing`.

## Effect conventions (server and build code)
- All I/O (D1, R2, fetch, email, auth, Turnstile, env) goes through an Effect service with a `Layer`. No direct binding access outside `src/server/services/`.
- No `try/catch`, no bare `Promise` chains, no `throw` in server code. Use `Effect.tryPromise` with a tagged error.
- Errors are `Data.TaggedError` classes in `src/server/errors.ts`; route handlers map them exhaustively.
- Validate every external input (request bodies, query params, env) with `Schema` at the boundary.
- Config via the `AppConfig` service, never `process.env` or raw `env.X` in business code.
- Exceptions, deliberately Effect-free: `/api/health` (`services/D1Health.ts`: only `select 1`, fixed body) and the marketing edge cache hit path (`services/EdgeCache.ts`, called from `src/server.ts` before the router: a hit loads no Effect, Drizzle, router or D1). Purging stays in the Effect `Cache` service.
- Each service has an in-memory test Layer; tests never hit real D1/R2.
- Never import `effect` from code that reaches the browser. Don't run Effect inside React components.
- Every new program ships with tests. File permissions (owner / editor / preview / download) live in one module and are fully tested.

## Data safety
- Production D1 `vizcad_auth` and R2 `vizcad-files-bucket` hold live user data. Never run remote migrations, `wrangler d1 execute --remote`, or R2 deletes without asking.
- Schema changes must be backward compatible until the cutover; never rename R2 keys.
- Staging infrastructure is code: Alchemy (`alchemy.run.ts`, staging only, docs/13-infra-alchemy.md). Add or change Workers, D1, R2, bindings and secrets there, never in the dashboard or with `wrangler` resource commands. Never run `alchemy destroy` or `alchemy unsafe nuke` (nuke scans the whole account, production included). Deploy only through `pnpm infra:plan` / `pnpm deploy:staging:alchemy`.

## UI non-negotiables
- Screen priority (D14): the app (`/app`, `/dashboard`, `/file/*`, team, billing, `/admin/*`) is desktop first but must fully work on mobile; the shared file page (`/shared/$token`), landing, marketing, blog and auth pages are mobile first (design at 320–430px before desktop). Everywhere: no horizontal scroll at 320px, tap targets ≥ 44px on touch, never disable zoom, contrast ≥ 4.5:1.
- Design follows `docs/03-design.md` once it exists. No default shadcn look, no gradients, no emoji headings, no per-section entrance animations. No `any`, no inline styles except for vtk canvas sizing.
- Before finishing any UI change: check 390px wide in light and dark, and run Lighthouse on changed marketing routes.

## Done means checked
`pnpm check` and `pnpm build` (bundle budgets) pass before work is reported as done. A mistake that could repeat becomes a check (lint rule, type, test, `src/architecture.test.ts`), not another sentence here.

## Skills
Skills live in `.claude/skills/<name>/SKILL.md` (pinned in `skills-lock.json`; `frontend-design` is vendored, Apache-2.0). Claude Code loads them by itself. **Other agents do not: open the files listed below for your task type and follow them** (plain Markdown). pstack skills (Lauren Tan / poteto, `cursor/plugins`, MIT) use Cursor names: read `.claude/docs/harness/claude-code.md` once per session to map them (`<pstack>` = `.claude/`); guide in `.claude/docs/guide/`. Core idea (the talk "All Code Is Slop (Except Mine)"): enforce quality with deterministic checks instead of prose rules. Agent role briefs: `.claude/agents/poteto-agent.md`, `.claude/agents/comment-sicko.md`.

Always: `principle-prove-it-works`, `principle-fix-root-causes`, `typescript-best-practices`.

| Task | Skills |
|---|---|
| Server code, programs, services (Effect) | `effect-ts` (plus `node_modules/effect/AGENTS.md`), `principle-boundary-discipline`, `principle-type-system-discipline`, `principle-make-operations-idempotent` |
| Cloudflare: Workers, D1, R2, bindings | `workers-best-practices`, `wrangler`, `cloudflare` |
| Email, Turnstile | `cloudflare-email-service`, `turnstile-spin` |
| Routes, loaders, server functions | `tanstack-start-best-practices`, `tanstack-router-best-practices` |
| React UI | `vercel-react-best-practices`, `vercel-composition-patterns`, `web-design-guidelines`, `frontend-design`, `principle-experience-first` (plus `docs/03-design.md`) |
| Marketing pages, performance | `web-perf`, `principle-explain-the-number`, `benchmark-checklist` |
| Tests, bug fixes | `tdd`, `principle-test-behavior-not-implementation`, `principle-attack-the-premise` |
| Design before code, refactors, migrations | `architect`, `how`, `why`, `principle-model-the-domain`, `principle-subtract-before-you-add`, `principle-migrate-callers-then-delete-legacy-apis`, `principle-sequence-verifiable-units`, `figure-it-out` |
| Code review | `blast-radius`, `interrogate`, `principle-test-behavior-not-implementation`, `no-comments` |
| Repeated agent mistakes, lint rules | `correct`, `principle-encode-lessons-in-structure`, `principle-build-the-lever`, `no-prose` |
| Long or unattended work | `poteto-mode`, `show-me-your-work`, `principle-outcome-oriented-execution`, `principle-never-block-on-the-human`, `principle-guard-the-context-window` |
| Docs and PR text | `technical-writing`, `unslop` |

Optional, user level (not in the repo): `ui-ux-pro-max` in `~/.claude/skills/` when present.

Every skill folder, kept in step with `.claude/skills` by `scripts/agentDocs.test.ts`:
<!-- skills:start -->
architect, arena, automate-me, benchmark-checklist, blast-radius, bro, cloudflare, cloudflare-email-service, correct, create-formal-verification-skill, create-verification-skill, effect-ts, figure-it-out, frontend-design, how, in-your-own-words, interrogate, ketchup, maintain-formal-verification-skill, maintain-verification-skill, no-comments, no-prose, poteto-help, poteto-mode, principle-attack-the-premise, principle-boundary-discipline, principle-build-the-lever, principle-encode-lessons-in-structure, principle-exhaust-the-design-space, principle-experience-first, principle-explain-the-number, principle-fix-root-causes, principle-foundational-thinking, principle-guard-the-context-window, principle-laziness-protocol, principle-make-operations-idempotent, principle-migrate-callers-then-delete-legacy-apis, principle-minimize-reader-load, principle-model-the-domain, principle-never-block-on-the-human, principle-outcome-oriented-execution, principle-prove-it-works, principle-redesign-from-first-principles, principle-separate-before-serializing-shared-state, principle-sequence-verifiable-units, principle-subtract-before-you-add, principle-test-behavior-not-implementation, principle-type-system-discipline, recall, reflect, reframe, setup-pstack, sharpen, show-me-your-work, statechart, swarm, tanstack-router-best-practices, tanstack-start-best-practices, tdd, teach, technical-writing, turnstile-spin, typescript-best-practices, unslop, vercel-composition-patterns, vercel-react-best-practices, web-design-guidelines, web-perf, why, workers-best-practices, wrangler
<!-- skills:end -->
