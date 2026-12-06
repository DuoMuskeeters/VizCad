# Review 4: viewer, Worker performance, infrastructure, verification harness

Branch `rewrite` @ `da62096`, read-only. Reviewed on 2026-12-07.
Lens: prove-it-works, explain-the-number, benchmark-checklist, guard-the-context-window, create-verification-skill, statechart, workers-best-practices, web-perf, wrangler.

## What I ran (evidence)

| Check | Result |
|---|---|
| `pnpm exec vitest run` | **180 files, 9 865 tests, all pass**, 18.4 s wall (761 % CPU). Output carries 26 `Not implemented: HTMLCanvasElement.getContext()` lines from jsdom, plus one stray `ERROR legal acceptance failed` log line |
| `node scripts/viewer-bundle-size.ts` (dist built 2026-12-07 01:25) | viewer chunk **158.2 / 160 KB gzip** (1.8 KB left). Parse Worker 159 KB gzip. OCCT WASM 3.1 MB gzip |
| Server bundle (`dist/server/assets`, 221 JS files) | **1.46 MB gzip** in total (Free plan limit: 3 MB). `worker-entry` is 742 KB raw / 157 KB gzip, and its sources are mostly `react-dom` (552 KB) and `@tanstack` (191 KB). `authOptions` (better-auth) is 306 KB gzip and lazy |
| Searched for CLAUDE.md rule breaks (try/catch or throw in `src/server`, `process.env`, `effect` imports in client code or routes, `style={`, binding access outside `services/`) | **0 violations.** The only `try` is in the test helper `memoryD1.ts`; `/api/health` is the documented exception |
| `.github/` | Does not exist. There is no CI on `rewrite` |
| Linter config (eslint, biome, oxlint) | None |

## Findings

Severity: **H** = can break prod, staging, or the cutover. **M** = a real defect, or a check that is missing for a rule the project depends on. **L** = a nit or hygiene issue.
"Check?" says whether a deterministic check could have caught it.

### Worker performance and the Free-plan 10 ms CPU budget

**F1 · H · CONFIRMED that it is missing: the CPU budget has never been measured on a deployed Worker, and nothing gates it.**
- Where: `docs/12-cms-seo-design.md:442,458,622,681`; `docs/11-viewer-design.md:520`; `docs/08-auth-org-design.md:319,327`; `docs/07-execution-plan.md:61` ("staging CPU ölçümü bekliyor", i.e. the staging CPU measurement is pending).
- Problem: every CPU number in the docs is local (PBKDF2 at 3–4 ms, the markdown limit of about 12 KB, the "miss ≤ 8 ms" target) or a target. The design rests on 10 ms, the user refuses the Paid plan, and the Free plan enforces CPU per invocation.
- Impact: these paths can fail with `exceededCpu` in prod and nobody would see it until users hit it: login with a legacy scrypt hash, the share-link password, a 2 000-entry scene save, edge-cache misses, admin markdown publishing, and crons (F2).
- Fix: add `scripts/staging-cpu.ts`. It queries the GraphQL Analytics API (`workersInvocationsAdaptive`, filtered on `scriptName: "vizcad-rewrite"`) for `cpuTimeP50`/`cpuTimeP99` and `status` per route or event type over the last N minutes. Run it after each `staging-verify-*.sh` pass, compare against a table of budgets kept in the repo, and exit 1 when a budget is broken. Follow explain-the-number: keep the run count, the spread and the limiting factor next to each number.
- Check? **Yes**, a script with budgets per route.

**F2 · H · PLAUSIBLE: the crons run on the Free plan and nobody watches them.**
- Where: `wrangler.jsonc:63`; `src/server.ts:51-54`; `src/server/programs/cron.ts:17-21,37-56`.
- CPU: each scheduled invocation does a dynamic `import()` of `entry.cron`. That chunk graph pulls in Effect, Drizzle and `live.ts` (815 KB raw chunk), and on a cold isolate it is evaluated inside the invocation. On low-traffic staging, every 10-minute `PURGE` tick is probably a cold start. The DAILY tick runs 5 jobs in a row (trash purge, access log, security log, contact, sessions) in one 10 ms invocation.
- Visibility: `job()` swallows every failure into `logError`, and `scheduled` hands the promise to `waitUntil`, so the dashboard shows the cron as succeeded. If the 90-day security-log prune or the 30-day trash purge stops running, the privacy policy is broken without anyone noticing.
- Cron count: the Cloudflare docs I know list **5 cron triggers per account** on Free. Staging uses 3; production adds 3 at cutover (plus whatever the legacy `vizcad` Worker already has), which makes at least 6. Verify this limit before the cutover.
- Fix:
  - Measure `scheduled` invocations with the F1 script (`eventType: scheduled`).
  - Split DAILY into separate expressions, or chain the work through a DO alarm.
  - Return the promise from `scheduled` (`async scheduled`) instead of only passing it to `waitUntil`.
  - Write a `cron_runs` row per job, and have the health check or admin page flag a job that has not succeeded in more than 2 periods.
  - Decide now whether staging crons get turned off at cutover or merged with production's.
- Check? **Yes.** The `cron_runs` staleness check, plus a `wranglerCrons.test.ts` assertion that the total crons across envs is ≤ 5 while on the Free plan.

**F3 · M · CONFIRMED composition, PLAUSIBLE impact: the edge-cache hit path is not as small as documented.**
- Where: `src/server.ts:9` (static `import handler from '@tanstack/react-start/server-entry'`).
- Problem: CLAUDE.md says "a hit loads no Effect, Drizzle, router or D1". Effect and Drizzle are absent, which I confirmed in the chunk. But the entry chunk evaluates `react-dom/server`, `router-core`, `seroval` and `isbot` (742 KB raw) on every isolate start, hits included.
- Impact: on the Free plan with low traffic, isolates are cold often, so every cold hit pays the parse and evaluation of about 740 KB. That counts toward startup time, and toward latency for the marketing pages that Lighthouse scores.
- Fix: in `serve()`, load the handler lazily (`const handler = () => import('@tanstack/react-start/server-entry')`) so a hit or a redirect evaluates only `server.ts`, `EdgeCache` and `rateLimitWindow`. Measure cold-hit time before and after (5+ alternating runs, `wrangler tail` `cpuTime`).
- Check? **Yes.** A build-time script that walks the static imports of `dist/server/index.js` (reuse `closeOver` from `checkMarketingJs.ts`) and fails if `react-dom` or `@tanstack` modules are reachable from the entry without a dynamic import.

**F4 · M · CONFIRMED: there is no budget for the size of the Worker bundle.**
- Where: `package.json:12` (the `build` script checks only marketing JS).
- Problem: the server bundle is 1.46 MB gzip against the Free plan's 3 MB limit, and it grew with better-auth, the CMS (CodeMirror is client-side, but `entry.cmsAdmin` is 162 KB gzip) and mdast.
- Impact: when it crosses 3 MB the deploy fails at upload time, with no warning before that.
- Fix: run `wrangler deploy --dry-run --outdir` or gzip `dist/server/assets/*.js` (without maps) in `checkMarketingJs` or a sibling script, with a ceiling of about 2.2 MB.
- Check? **Yes.**

**F5 · M · CONFIRMED: the viewer chunk budget is not enforced and has 1.8 KB left.**
- Where: `scripts/viewer-bundle-size.ts:39-43`; `package.json:13`.
- Problem: `size:viewer` runs only by hand. Neither `build`, `check` nor `deploy:staging` calls it. The chunk is at 158.2 of 160 KB, so the next 5d tool will cross it silently. The units are also inconsistent: the viewer is measured in gzip, marketing in brotli.
- Fix: add it to `build`, next to `checkMarketingJs`, and switch to brotli to match the bytes on the wire.
- Check? **Yes**, a one-line change.

**F6 · L · PLAUSIBLE: logs are not structured for Workers Logs.**
- Where: `src/server/http/respond.ts:108`; `src/server/programs/cron.ts:20-21`.
- Problem: Effect's `defaultLogger` calls `console.log("[date] ERROR (#n):", message, annotations)` with several arguments (`node_modules/effect/src/internal/effect.ts` around line 7017). Workers Logs indexes fields only from a single JSON object, so `requestId`, `error` (the tag) and `job` cannot be filtered or turned into alerts.
- Fix: provide `Logger.layer([Logger.consoleJson])` in the live layers (`services/live.ts`). Tests keep the default logger.
- Check? **Yes.** A unit test that the live logger emits a single JSON object.

### Viewer (`src/viewer`)

**F7 · M · CONFIRMED: `download()` holds the model in memory twice at peak.**
- Where: `src/viewer/pipeline.ts:144-158`.
- Problem: the chunks are collected and then copied into a new `Uint8Array(received)`. For a 50 MB STEP that means 100 MB of JS heap on the main thread before the transfer to the Worker, while the Worker then needs up to 1.7 GB of WASM.
- Impact: on mid-range devices this is the main-thread out-of-memory risk the bench never measured (the bench Worker downloads the file itself).
- Fix: when `content-length` is known, allocate `new Uint8Array(total)` once and write into it, falling back to the chunk path if more bytes arrive than declared. Alternatively, stream the response straight into the Worker.
- Check? **Partly.** A unit test can assert a single allocation for a known length (count calls to a spied `Uint8Array`).

**F8 · M · PLAUSIBLE: tablets are not treated as phones, so an iPad converts a STEP of up to 50 MB.**
- Where: `src/viewer/device.ts:15`.
- Problem: Safari does not expose `deviceMemory`, and an iPad has a short side of 744 px or more, so `isPhone` is false. The STEP then opens automatically and needs up to 1.7 GB of WASM.
- Impact: iPadOS Safari tab limits are often below that, so the Worker gets killed. That shows up as `out_of_memory`, which is then **recorded as the file's failure** (F9). The real-device measurement is still open (`docs/11:586`).
- Fix: also treat a coarse pointer without a fine pointer (`!matchMedia('(any-pointer: fine)').matches`) as a constrained device for conversion, or cap tablet conversion at about 15 MB.
- Check? Unit tests on the hint matrix are easy. The truth needs a real device.

**F9 · L · PLAUSIBLE: failures that depend on the device are stored as failures of the file.**
- Where: `src/app/files/derivative.ts:13`; `src/server/derivative.ts:34`; `src/viewer/Viewer.client.tsx:357-361`; `src/app/files/UploadProvider.tsx:340`.
- Problem: `timeout` and `out_of_memory` describe the machine that ran the conversion, not the file. Once one weak desktop, or an iPad (F8), records them, every later viewer sees "thumbnail + download". Only an edit user's explicit retry converts again.
- Fix: record `timeout`/`out_of_memory` together with a device class, and let a stronger device (`deviceMemory >= 8`) retry automatically once. Or keep only the file-intrinsic codes as terminal.
- Check? Yes, as a test on `RECORDED_CODES` semantics.

**F10 · L · CONFIRMED: `run()` leaks the timer and the Worker when `postMessage` throws.**
- Where: `src/viewer/pipeline.ts:94`.
- Problem: if `postMessage` throws synchronously (a detached buffer, or a `DataCloneError`), the timer and the Worker live on until `PARSE_TIMEOUT_MS`, which is 5 minutes.
- Fix: wrap the call so it settles the job with `finish(failed('corrupt'))`. Note that `pipeline.ts` is client code; the no-try rule covers server code only.
- Check? Yes, a unit test with a fake Worker whose `postMessage` throws.

**F11 · L · PLAUSIBLE: a lost WebGL context that never comes back leaves a blank canvas.**
- Where: `src/viewer/scene/createScene.ts:170-179`.
- Problem: `webglcontextlost` sets `lost = true`, and nothing reaches the UI. Phones drop contexts when the tab goes to the background. If `webglcontextrestored` never fires, the person sees an empty canvas with no message or retry.
- Fix: after about 3 s in the lost state, dispatch `fail('webgl')` or show a "Reload view" control.
- Check? Yes, a jsdom test that fires `webglcontextlost` on the canvas.

**Good:**
- The parse Worker is one job per Worker, with terminate on cancel and a timeout.
- The OCCT module is cached and its failures are not.
- Zero triangles count as an error (D22).
- The GLB is exported before the thumbnail, so nothing is consumed twice.
- The server reads only the 20-byte GLB header.
- `completeDerivative` queues the GLB it replaces for deletion and handles races with guarded batches.
- The upload flow converts one job at a time and supersedes older jobs per file.
- The reducer ignores late `progress`, `ready` and `fail` actions.
- The scene renders on demand.
- DPR is capped at 2.

### Infra, env separation and scripts

**F12 · H · CONFIRMED: there is no CI and no pre-deploy gate on `rewrite`.**
- Where: no `.github/`; `scripts/staging.ts:55-62`.
- Problem: `deploy:staging` runs `vite build` and the marketing size check only. It does not run `pnpm check`, does not check for a clean tree, does not compare pending D1 migrations with what the code needs, and does not run a smoke test afterwards. The docs record a real near-miss: "0017 staging D1'e uygulanmadı, Worker dağıtılmadı" (0017 not applied to staging D1, Worker not deployed; `docs/11:519`). Deploying before migrating would have served 500s.
- Fix: make `deploy` run the following in order, stopping on any failure:
  1. `pnpm check`
  2. `git diff --quiet`, or warn and stamp `-dirty` into `BUILD_ID`
  3. `wrangler d1 migrations list vizcad-staging --remote`, failing if anything is pending
  4. build and deploy
  5. `curl /api/health` must return 200
  6. one marketing URL must answer `x-…-cache: miss`, then `hit`

  Add a minimal GitHub Actions workflow on `rewrite*` running `pnpm check && pnpm build`. Pushing `rewrite*` is allowed by the push policy.
- Check? **Yes.** This is the gate itself.

**F13 · L · CONFIRMED: `migrate`, `backfill` and `materialize` do not verify the top-level config when no redirect exists.**
- Where: `scripts/staging.ts:52-54,64-66,75-76`.
- Problem: `if (target) verify(target)` skips `wrangler.jsonc` itself. Safety rests on `vizcad-staging` being named explicitly. That holds, but it is one layer, not two.
- Fix: run `checkStagingConfig` on the parsed `wrangler.jsonc` with `env` removed.
- Check? Yes.

**F14 · L · PLAUSIBLE: the staging custom domain lives only in the dashboard.**
- Where: `wrangler.jsonc:41,85-108` (no `routes` / `custom_domain`, but `SITE_URL=https://staging.viz-cad.com`).
- Problem: the `staging-verify-*.sh` scripts reject anything except `https://vizcad-rewrite.*.workers.dev` (for example `scripts/staging-verify-files.sh:19`). So the edge-cache key host, which is `SITE_URL`, can never be exercised by the scripted checks.
- Fix: declare `routes: [{ pattern: "staging.viz-cad.com", custom_domain: true }]` at the top level (env.production does not inherit `routes`), and let the verify scripts accept both hosts.
- Check? Yes, `stagingGuard.test.ts` can assert it.

**F15 · M · CONFIRMED: the screenshot harness is not portable and does not fail.**
- Where:
  - `scripts/shoot-*.cjs:1-5` (all nine `require('/Users/ferhat/jobspy-scraper/apply-agent/node_modules/playwright-core')`)
  - `scripts/shoot-app.cjs:104`, `shoot-assembly.cjs:178`, `shoot-viewer.cjs` (overflow is printed but the exit code stays 0; only `shoot-auth.cjs:47` exits 1)
  - `scripts/shoot-viewer.cjs:17-26` (selectors are Turkish UI copy: 'Bu cihazda aç', 'Kenarlar')
- Problem: the scripts depend on another project's `node_modules`, so they break in delegate worktrees, on another machine, or when that project is upgraded or deleted. An overflow is not a failure. Any i18n change breaks the selectors.
- Fix:
  - Add `playwright-core` (pinned) as a devDependency.
  - Exit 1 on overflow or on an error.
  - Drive through `data-ui`/ARIA handles that are independent of locale, or run the `en` locale.
  - Add a `data-viewer-state="loading|ready|error"` attribute on the viewer `<section>` so scripts do not have to infer readiness from `.invisible` class names.
- Check? **Yes.**

**F16 · L · CONFIRMED: 432 PNGs (44 MB) are committed under `design/ui-shots`.**
- Problem: every worktree copies them, and the memory notes say delegate worktrees already filled the disk (SQLITE_FULL). Evidence also belongs per run, not overwritten in git.
- Fix: keep 1–2 reference shots per screen in git, write run evidence to `.verify/` (gitignored), and archive the rest outside the repo.
- Check? Yes, a size check on the tracked `design/ui-shots/`.

### Test infrastructure

**F17 · M · CONFIRMED: none of the CLAUDE.md rules are enforced by a lint rule or a test.**
- Rules affected: no `any`, no inline styles, no try/catch/throw in `src/server`, no `import('effect')` in routes, no `effect` in client code, no binding access outside `services/`, no `process.env`.
- Problem: today there are **zero violations**, which speaks well of the reviews, but this is the "prose rule" pattern that the pstack talk says to replace. Some targeted tests already exist (`noPresignedDownload.test.ts`, `noToast.test.ts`, `styles.test.ts`).
- Fix: one `src/architecture.test.ts` that scans the source tree with regex and import-graph rules (the same approach as `noToast.test.ts`), or oxlint with `no-restricted-imports`/`no-restricted-syntax` plus a `pnpm lint` step inside `check`.
- Check? **Yes**, which is the point.

**F18 · L · CONFIRMED: test output is noisy.**
- Problem: there are 26 jsdom `getContext` lines and an `ERROR` log line from `scripts/materializeLegacyTranslations.test.ts` (an expected failure path that still logs). For agents this is context-window waste and trains them to ignore `ERROR` (guard-the-context-window).
- Fix: stub `HTMLCanvasElement.prototype.getContext` in a jsdom setup file, give the test that expects the error a silent `Logger` layer, and add `onConsoleLog` in `vitest.config.ts` that fails on any unexpected `ERROR`.
- Check? Yes.

**Good:**
- `Db.memory` applies every real migration on `node:sqlite` behind the same Drizzle driver, with the Effect `Clock` wired into `unixepoch()`.
- Batches are all-or-nothing.
- Each test gets a fresh database through `acquireRelease`.
- Migrations have their own additive and legacy tests.
- `stagingGuard.test.ts` and `wranglerCrons.test.ts` tie the config to the code.
- `once()` in `live.ts` does not cache a failed build.
- `deferOf` relies on the isolate-wide `waitUntil` from `cloudflare:workers`, which is correct.

### Measurement hygiene (explain-the-number)

**F19 · M · CONFIRMED: the performance numbers that decisions rest on are thinner than the checklist asks for.**
- Where: `docs/10-viewer-engine.md:42-44`.
- Desktop figures are the median of **2 runs**; the checklist's Q5 asks for at least 5 alternating runs. Mobile figures are a **single run** under CDP 4× throttling, and the doc itself says throttling does not reach the Worker (1.7× instead of 4×). No real device has been tested.
- `docs/11:516` records the viewer chunk to two decimals (158.64 KB) as if it were stable. These are directional numbers; the engine choice (vtk vs three, 7×) survives the noise.
- Still unproven:
  - mid-range Android: 15 MB GLB opening in under 3 s, with no crash within 60 s
  - A3 part thumbnails on a 455-part single-level assembly
  - Worker CPU (F1)
- Fix:
  - Keep runs, spread and the limiting factor with each number.
  - Add a `bench/viewer/run-bench.mjs --runs 5 --alternate` default.
  - Put real-device numbers in a results JSON with the device model.
  - Mark every number in the docs as measured, estimated or target.
- Check? Partly. The bench script can refuse to write a summary when fewer than 5 runs exist.

### State machines worth modelling (statechart)

There is no race bug I could confirm, but two flows have enough parallel actors to justify a small TLA+ model before 5d and the cutover.
1. **The derivative lifecycle.** States: file `none → pending session(s) → ready | failed | too_large`. Actors: the upload path in the uploader's tab, the lazy path when an editor opens the file on a desktop (several tabs or users), version uploads and restores, trash, the hourly expiry cron, and the deletion queue. Invariants:
   - the GLB that `files.derivativeR2Key` points to always belongs to the current `r2Key`
   - every GLB key that is replaced or expired gets queued for deletion exactly once
   - `failed` never overwrites `ready`
2. **The viewer load effect** (`Viewer.client.tsx:320-398`): attempts, cancel, rebuild (`fromSource` is sticky and is never reset after a rebuild, so every later Retry rebuilds from source), unmount, and the GLB branch against the source branch. This is cheaper to cover with a table-driven test than with TLA+.

## The verification harness (Lauren Tan's "drive the real app" bar)

**Today:**
- **Unit and integration:** excellent. 9 865 tests, memory layers, migration tests.
- **Staging acceptance:** `scripts/staging-verify-{files,uploads,sharing,comments}.sh` are good journeys. They call the real API, run real R2 PUTs, check D1 and R2 afterwards, and print PASS/FAIL with counts. The gaps:
  - they need a hand-pasted `COOKIE`
  - they accept only the workers.dev host
  - nothing covers **viewer, derivative, scene, CMS, edge cache or crons**
  - 5c staging acceptance is open (`docs/11:519`)
- **UI:** the `shoot-*.cjs` scripts plus `?fixture=` in-memory scenarios (DEV-only). They take screenshots but assert almost nothing, and they are not portable (F15).
- **Missing:**
  - a single entry point
  - a doctor step
  - a feature map
  - a local end-to-end against `pnpm dev` with a real local D1 and R2 and a seeded, signed-in user
  - stable state handles in the DOM
  - an evidence location outside git

**Verdict:** there are journeys, but no harness that an agent can pick up cold and use. The highest-leverage next step is to build the `verify-vizcad` skill below and **prove it once end to end** before the 5d staging acceptance.

### Proposed `.claude/skills/verify-vizcad/`

```
SKILL.md
features/README.md
features/upload-derivative.md   # STEP upload → GLB + thumbnail stored
features/viewer-open.md         # GLB vs source path, phone rule, errors
features/assembly-studio.md     # folder view, select/paint, scene persist, new-version match band
features/share-link.md          # /s/$token view-only: preview opens, source not downloadable, 390px tap-to-open
features/marketing-cache.md     # hit/miss/304, purge on publish, noindex on staging
features/auth.md                # sign-up → verify → sign-in (staging allowlist)
scripts/seed-local.ts           # verified user + company workspace + session cookie for local D1
scripts/drive.ts                # playwright-core (repo devDependency) journeys, exit 1 on any failed assertion
scripts/doctor.sh
```

- **Launch (local):**
  1. `pnpm db:migrate:local`
  2. `node .claude/skills/verify-vizcad/scripts/seed-local.ts`, which writes `.verify/session.cookie` and signs the cookie with the `.dev.vars` `BETTER_AUTH_SECRET` (the same code as `sessionCookie.ts`)
  3. `pnpm dev --port 3100 &`, record the PID
  4. ready when `GET /api/health` returns `200 {"ok":true}`
- **Launch (staging):** `SITE=https://staging.viz-cad.com`, with the cookie taken through `request_secret` and never written to the repo. Read-only journeys plus self-cleaning `verify-*` files, as in the existing `.sh` scripts.
- **Doctor:**
  - the health check
  - the port is owned by our PID
  - the number of local migrations applied equals the `drizzle/meta/_journal.json` entries
  - `.dev.vars` has the keys `AppConfig` needs
  - `playwright-core` resolves from the repo
  - the GPU flag works (`--use-angle=metal`), since the viewer needs WebGL; on failure, use SwiftShader and say so
- **Drive and assert** (stable handles; add `data-viewer-state` and `data-derivative-state`):
  1. *Upload, then derivative.* Upload `as1-oc-214.stp` (0.4 MB, already in the repo's test fixtures). Poll the file view until `model.kind === 'derivative'`. Assert in local D1 that `files.derivativeState='ready'`, that `derivativeR2Key` ends in `.glb`, and that the R2 object exists with a valid GLB header. Assert that the thumbnail object exists.
  2. *Viewer.* Open `/app/files/<id>`. Wait for `data-viewer-state=ready`. Read `stats` (18 parts). Assert that the network shows no `occt-import-js*.wasm` request on the GLB path.
  3. *Studio.* Enter the folder, select a part, paint it, reload, and assert the colour persists (`GET scene` and `file_scenes` row). Upload v2 and assert the match band shows.
  4. *Share.* Create a view-only link. Open `/s/<token>` at 390×844 with a coarse pointer. Assert there is a tap-to-open button, the 3D view opens, there is no download control, and the source route answers 403.
  5. *Marketing.* Request `/` twice. Assert `miss`, then `hit`, then a `304` with `If-None-Match`, and `X-Robots-Tag: noindex` on staging.
  6. *Layout sweep.* Every visited page at 320/390/1280, light and dark. The run fails on `scrollWidth > clientWidth`, on a tap target smaller than 44 px (query the interactive elements), or on a console error.
  7. *(Staging only)* run `staging-cpu.ts` (F1) over the window of the journeys.
- **Evidence:** `.verify/<ISO timestamp>/` (gitignored) holds a screenshot per step, a HAR, a `results.json` with each assertion's expected and actual value, and the D1 rows and R2 heads it checked. The final line prints the folder path and the `PASS n / FAIL m` counts.
- **Cleanup:** kill only the recorded PID. Local state lives under `--persist-to .verify/<ts>/state`, so the user's `.wrangler/state` is never touched. On staging, delete the `verify-*` files through the API, which purges them. Evidence is never deleted.
- **Isolation:** port 3100 and a persist directory per run, so it can run beside the user's own `pnpm dev` on 3000.

## Top 10

| # | Finding | Sev | Status |
|---|---|---|---|
| 1 | F12 No CI or pre-deploy gate (check, pending migrations, smoke) on `rewrite` | H | CONFIRMED |
| 2 | F1 Free-plan CPU never measured on a deployed Worker, no gate | H | CONFIRMED (missing) |
| 3 | F2 Crons: cold Effect+Drizzle import inside a 10 ms invocation, silent failures, account cron limit at cutover | H | PLAUSIBLE |
| 4 | F17 CLAUDE.md rules are prose only: no lint or architecture test (0 violations today) | M | CONFIRMED |
| 5 | F15 Screenshot harness tied to another project's Playwright; overflow does not fail; Turkish copy as selectors | M | CONFIRMED |
| 6 | F5 Viewer chunk at 158.2/160 KB, budget not wired into build | M | CONFIRMED |
| 7 | F3 Edge-cache hit still evaluates react-dom/server and router-core (742 KB entry) | M | CONFIRMED / impact PLAUSIBLE |
| 8 | F7 `download()` holds the model twice at peak | M | CONFIRMED |
| 9 | F8 + F9 iPad converts up to 50 MB of STEP; OOM or timeout then becomes the file's permanent failure | M | PLAUSIBLE |
| 10 | F4 No Worker bundle-size budget (1.46/3 MB gzip) | M | CONFIRMED |

## Proposed deterministic checks (cheapest first)

1. `build`: add `node scripts/viewer-bundle-size.ts` (brotli) plus a Worker bundle ceiling of about 2.2 MB gzip (F4, F5).
2. `src/architecture.test.ts`: the server has no `try`/`throw`/`process.env`; no `effect` import is reachable from routes or client code; bindings are used only in `services/`; no `style={` except the vtk canvas; no `any` outside `routeTree.gen.ts` (F17).
3. An entry-graph test: no `react-dom` or `@tanstack` module is statically reachable from `dist/server/index.js` (F3).
4. `wranglerCrons.test.ts`: crons across envs ≤ the Free account limit; staging `routes` declared (F2, F14).
5. `scripts/staging.ts deploy`: `pnpm check`, then no pending D1 migrations, then build, deploy, `/api/health`, and the marketing miss→hit smoke (F12).
6. `scripts/staging-cpu.ts`: GraphQL `cpuTimeP99` per route and per cron against a committed budget table, exit 1 when over (F1, F2).
7. A `cron_runs` table plus a staleness flag in `/admin` (F2).
8. Vitest `onConsoleLog`: fail on an unexpected `ERROR` and stub canvas `getContext` (F18).
9. Shoot and verify scripts: `playwright-core` in devDependencies, exit 1 on overflow, `data-viewer-state` handles (F15).
10. A minimal GitHub Actions workflow on `rewrite*`: `pnpm check && pnpm build` (F12).
11. The `verify-vizcad` skill above, proved once end to end, with `features/` kept current through `maintain-verification-skill`.
