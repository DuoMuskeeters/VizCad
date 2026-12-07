# CLAUDE.md

VizCad: an organization management panel for B2B and B2C companies, built around CAD files (vtk.js viewer, storage, sharing, collaboration). Live at viz-cad.com with real users. The project is being **rewritten from scratch** on the `rewrite` branch, on the same stack as the ferhat-portfolio project. Read `docs/01-decisions.md` (source of truth) and `docs/00-refactor-plan.md` first. Docs are in Turkish.

During the rewrite the old code is reference only. Port features into the new structure; don't patch the old files. `gemini.md` describes the old conventions and is superseded by this file.

## Target stack
TanStack Start 1.169 + Router 1.170 on Cloudflare Workers · React 19.2 · TypeScript 6 strict · Vite 8 · Effect 4.1.5 · D1 + Drizzle 0.45 · R2 · Turnstile · Tailwind v4 · pnpm 10 · Vitest 5 + `@effect/vitest`. App-specific: `@kitware/vtk.js`, `occt-import-js` (in a Web Worker), `better-auth` (behind an Effect service), `aws4fetch` (R2 presigned URLs).

## Commands (target)
`pnpm dev` (port 3000) · `pnpm check` (tsc + vitest) · `pnpm build` · `pnpm db:generate` / `pnpm db:migrate:local` / `pnpm db:migrate:staging` · `pnpm cf-typegen`. Deploys happen on push to `main` (Workers Builds). In `wrangler.jsonc` the top level is staging (`vizcad-rewrite`, staging D1/R2); production is `env.production` and is only ever targeted explicitly (`--env production`), with the user's approval.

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
- Alchemy (`alchemy.run.ts`, staging only, docs/13-infra-alchemy.md): never run `alchemy destroy` or `alchemy unsafe nuke` (nuke scans the whole account, production included). Deploy only through `pnpm infra:plan` / `pnpm deploy:staging:alchemy`.

## UI non-negotiables
- Screen priority (D14): the app (`/app`, `/dashboard`, `/file/*`, team, billing, `/admin/*`) is desktop first but must fully work on mobile; the shared file page (`/shared/$token`), landing, marketing, blog and auth pages are mobile first (design at 320–430px before desktop). Everywhere: no horizontal scroll at 320px, tap targets ≥ 44px on touch, never disable zoom, contrast ≥ 4.5:1.
- Design follows `docs/03-design.md` once it exists. No default shadcn look, no gradients, no emoji headings, no per-section entrance animations. No `any`, no inline styles except for vtk canvas sizing.
- Before finishing any UI change: check 390px wide in light and dark, and run Lighthouse on changed marketing routes.

## Skills
Project skills live in `.claude/skills` (pinned in `skills-lock.json`): Effect, Cloudflare (workers, wrangler, email, turnstile, web-perf), TanStack Start/Router, React best practices, web design guidelines. Use them.

## pstack (agent workflow skills)
pstack (Lauren Tan / poteto, `cursor/plugins`, MIT) is installed as project skills in `.claude/skills/` (`poteto-mode`, `principle-*`, `architect`, `blast-radius`, `tdd`, `statechart`, `why`, `how`, …) plus agents in `.claude/agents/` (`poteto-agent`, `comment-sicko`). Skills use Cursor names: read `.claude/docs/harness/claude-code.md` once per session and map them (`<pstack>` = `.claude/`). Guide: `.claude/docs/guide/`. Core idea (the talk "All Code Is Slop (Except Mine)"): enforce quality with deterministic checks (types, lint rules, tests, runtime verification) instead of prose rules; turn each repeated agent mistake into a check.
