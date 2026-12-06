# Review 3: client side (VizCad rewrite, branch `rewrite`, read-only)

Scope: `src/app`, `src/admin` (skimmed), `src/auth`, `src/components`, `src/routes`, `src/i18n`, `src/shared` (client side), marketing and blog pages.
Lenses: CLAUDE.md UI rules, docs/03 §1/§5/§6, D14/D20–D22, pstack principles (experience-first, model-the-domain, separate-before-serializing), typescript-best-practices, React/composition/TanStack/web-design skills.

What I ran:
- `pnpm vitest run src/app src/auth src/components src/i18n`: 45 files, 343 tests, all pass.
- `pnpm build`: OK. The marketing JS budget check passes (worst route 122.7 KB brotli, under the 125 KB ceiling but over the 120 KB §7.5 target).
- Scanned `dist/client/assets`: no `effect`, Drizzle, better-auth or node:sqlite code reaches the client.

I did not run a browser, Lighthouse or axe. So 320 px overflow, contrast and tap-target findings come from reading the code, not from measuring.

Severity: **High** = wrong data or security-adjacent, or a broken flow for real users. **Medium** = visible defect, a11y or i18n failure, or a likely race. **Low** = polish, perf or maintainability.
Status: **CONFIRMED** = I verified it from the code (and by running it where noted). **PLAUSIBLE** = the mechanism is real but the trigger depends on timing or usage.

---

## High

### H1. Queued or retried uploads go to whichever workspace is active when they *start*, not the one they were queued in. CONFIRMED
- `src/app/files/UploadProvider.tsx:289`: `const workspaceId = active.id`.
- `:355-372`: `run` reads that closure value.
- `:393-400`: `start` stores `targetFileId` and `projectId` on the `UploadItem` but not `workspaceId`.
- `:415`: `retry` re-queues the item. The provider stays mounted across workspace switches (`AppLayout.tsx` ReadyFrame), and the start effect runs again when `run` changes.
- **Impact:** a user drops 6 files into company workspace A (CONCURRENCY = 2) and switches to their personal workspace (or to another customer's workspace) while 4 are still queued. Those 4 are uploaded into the *new* workspace. A "Retry" after a switch does the same. Company CAD files can end up in a workspace other people see. Items that carry A's `projectId` fail with a confusing error instead.
- **Fix:** store `workspaceId` (and the project) on `UploadItem` in `start` and use `item.workspaceId` in `run`. Optionally, block or confirm a workspace switch while uploads are running.
- **Check:** a test that queues 3 files with `put` held, switches workspace, releases, and asserts every `createUpload` body carries A. Making `UploadItem` a discriminated union with a required `workspaceId` makes forgetting it a type error.

### H2. Sign-out ignores failure and tells the user they are signed out. CONFIRMED
- `src/app/AppLayout.tsx:75`, `src/app/settings/SettingsPage.tsx:94`, `src/app/invite/InvitePage.tsx:207` all `await postAuth('/sign-out')` and navigate to `/sign-in` whatever the result.
- **Impact:** if the request fails (network drop, 5xx), the person sees the sign-in page and assumes the session ended, but the cookie is still valid. On a shared or office computer the next person reopens `/app` as them. The logic is also copied three times.
- **Fix:** one `useSignOut()` hook. On failure keep the page and show a toast with retry, and only navigate on `ok`.
- **Check:** a test with a failing fetcher asserting no navigation and an error toast. A `no-restricted-syntax` rule banning `postAuth('/sign-out'` outside the hook.

---

## Medium

### M1. Translation interpolation corrupts user-controlled values. CONFIRMED (ran it)
- `src/i18n/context.tsx:58` and `:77` use `str.replace(new RegExp('\\{k\\}','g'), String(v))`. The replacement string goes through `$&`, `$1`, `` $` `` and `$'` substitution, and the parameters are substituted one after another.
- `node -e` check: `'Uploaded {name}'.replace(/\{name\}/g, 'Q$&R.step')` gives `Uploaded Q{name}R.step`.
- **Impact:**
  - File, workspace, person and email names containing `$&` or `$'` show up mangled in toasts, upload rows, dialogs and invites.
  - A workspace named `{email}` gets the next parameter substituted into it.
- **Fix:** reuse `formatText` from `src/i18n/marketingBase.ts:41`. It makes one pass and uses a replacement function. While there, memoise the provider value: `{locale, setLocale, t}` is rebuilt on every provider render, and the provider re-renders on every navigation because `RootComponent` subscribes to the pathname.
- **Check:** a unit test `t('x', { name: 'a$&b{other}' })` that expects the text back unchanged.

### M2. App UI in de/es/fr is English, but `<html lang>` is set to de/es/fr. CONFIRMED
- `src/i18n/dict.ts:245-247` sets `de: { ...en }`, `es: { ...en }`, `fr: { ...en }`.
- `src/i18n/context.tsx:39` and `:46` then set `document.documentElement.lang = detected`.
- **Impact:** screen readers read English UI with a German, Spanish or French voice (WCAG 3.1.1). Dates and numbers use the de/fr locale inside English sentences. CLAUDE.md promises 5 locales, but the app has only en and tr. The fallback is allowed, but the user gets no notice of it.
- **Fix:** set `lang` to the locale the dictionary actually provides (`'en'` while de/es/fr are copies), or set `lang="en"` on fallback strings. Track the de/es/fr app translations as a known gap.
- **Check:** a test that `document.documentElement.lang` equals the locale the dictionary serves. Typing `translations` so de/es/fr must be `Record<I18nKey,string>` objects written out (not spreads) once translations land.

### M3. Hard-coded Turkish defaults in UI primitives leak into every locale. CONFIRMED
- `src/components/ui/Dialog.tsx:34-35` (`backLabel='Geri'`, `closeLabel='Kapat'`).
- `AppShell.tsx:36` (`'Menü'`, `'İçeriğe geç'`, `SidebarSearchButton 'Ara'`).
- `SelectionBar.tsx:26-27`, `WorkspaceSwitcher.tsx:55`.
- Callers that omit `closeLabel`: `RenameDialog` and `MoveDialog` (`src/app/files/FileDialogs.tsx:47`, `:176`), `ShareDialog` (`src/app/files/ShareDialog.tsx:248`), and the admin `PostsPage`, `PostEditor` (×2) and `LegalPage`.
- **Impact:** English, German and other users hear "Kapat" on the close button of the rename, move and share dialogs, the three most-used dialogs.
- **Fix:** remove the defaults and make the label props required.
- **Check:** this is a type check, and the best kind. Required props make every missing label a compile error.

### M4. Root 404 is Turkish on every path. CONFIRMED
- `src/routes/__root.tsx:66-75` hard-codes "Bu sayfa yok…" and "Ana sayfaya dön" with no i18n.
- It renders for `/pricing/xyz` on the English site, under `<html lang="en">`.
- **Fix:** choose the text by `localeOfPath(pathname)` from `sharedTexts`, as `CmsPageFailed` already does.
- **Check:** a lint rule against literal JSX strings (see "Proposed checks"). A routes test rendering not-found for `/` and `/tr/…` and asserting the language.

### M5. Blog, author and marketing pages contain hard-coded English. CONFIRMED
- `src/routes/{-$locale}/blog/$slug.tsx:111,113`, `blog/-list.tsx:16,31,49`, `authors/$slug.tsx:69,85,95`.
- `BlogParts.tsx:142` ("Go to the blog").
- The aria-labels "Main", "Footer", "Pages", "Breadcrumb", "Tags", "About the author" (`MarketingShell.tsx:45,65`, `PostArticle.tsx:15,75,114`, `LegalArticle.tsx:25`, `BlogParts.tsx:109`).
- **Impact:** `/tr/blog/...` shows "Something broke", "No posts yet" and "Posts" in English, and announces English landmarks. This breaks K2 (the URL decides the language).
- **Fix:** add the keys to the marketing registry (`shared.*`), which the admin can then override per locale.
- **Check:** the same literal-string lint, scoped to `src/routes/{-$locale}` and `src/components/marketing`.

### M6. "Disabled + reason" is not met on touch or phone in two places (docs/03 §1, §6). CONFIRMED
- **Bulk bar:** `src/components/ui/SelectionBar.tsx:52-67`, used at `src/app/files/FilesPage.tsx:310,313`.
  - It uses the native `disabled` attribute, so the button is not focusable and has no `disabled:` styling: it looks enabled and does nothing.
  - The reason is a `title` attribute, which never shows on touch. Below 900 px the button is icon-only, so the reason is completely hidden.
- **Activity sidebar entry for non-managers:** `src/app/AppLayout.tsx:23-32`.
  - The reason is in a Radix Tooltip, which ignores touch, plus `sr-only` text. A tap in the mobile drawer does nothing.
  - `Button` already solves this (`disabledReason` opens the tooltip on tap); this item bypasses it.
- **Fix:** give `SelectionBarAction` a `disabledReason` that mirrors `Button` (`aria-disabled`, tooltip opened on tap, `sr-only` description, blocked style). Build `DisabledNavItem` on `Button`'s mechanism.
- **Check:** a lint rule banning `title=` on interactive elements in `src/app`. A test that tapping a blocked item shows the reason text.

### M7. Escape closes two layers at once (studio). PLAUSIBLE (mechanism confirmed)
- `src/app/files/studio/useTools.ts:131-139` and `src/app/files/FileDetailPage.tsx:519-527` add `window` `keydown` listeners that don't check `event.defaultPrevented`.
- Radix `DismissableLayer` (`node_modules/.../react-dismissable-layer/dist/index.mjs:92-99`) handles Escape in a capture listener and calls `preventDefault()` but not `stopPropagation()`.
- **Impact:** with a tool card (measure or section) or the phone sheet open, pressing Escape to close a menu, the share dialog or the STL dialog also closes the tool card or the sheet. The user loses their measurement context.
- **Fix:** `if (event.defaultPrevented) return`, inside one shared `useEscape(handler)` hook.
- **Check:** a `no-restricted-syntax` rule against `addEventListener('keydown'` in `src/app` outside `useEscape`. A test: open a menu with a tool active, press Escape, and the tool stays open.

### M8. Onboarding is blank when the workspace list fails to load. CONFIRMED
- `src/app/onboarding/OnboardingPage.tsx:55-58,119`: `allowed` is set only when `state.status === 'ready'`, and `if (!allowed || state.status === 'loading') return null`.
- **Impact:** on `state.status === 'error'` (5xx, offline), a brand-new sign-up sees a white page with no retry. During loading the page is also empty instead of a skeleton (D14 auth and onboarding are mobile first).
- **Fix:** render the same error alert with Retry as `AppLayout`'s `Frame`, and a skeleton while loading.
- **Check:** a screen test with `listMyWorkspaces` returning 500 that asserts a retry button.

### M9. Google sign-in and sign-up drop `next`. CONFIRMED (only applies when `VITE_GOOGLE_SIGN_IN=true`)
- `src/auth/forms.tsx:110,224` call `startGoogle('/app')`.
- **Impact:** a guest who opens `/invite/$id` → `/sign-in?next=/invite/…` and picks Google lands on `/app` and never sees the invitation. B2B onboarding breaks for Google users.
- **Fix:** pass `next ?? '/app'` as the callback (it is already validated by `safeNext`), and `rememberNext(next)` before redirecting for sign-up.
- **Check:** a test asserting the `callbackURL` in the `/sign-in/social` body.

### M10. A stale stored `next` beats the explicit one. CONFIRMED
- `src/auth/pages.tsx:14`: `takeNext() ?? next ?? '/app'`.
- **Impact:** someone starts sign-up from invitation A, verifies on another device, and later signs in from `/sign-in?next=/app/files/X`. They are sent to invitation A, because the localStorage value wins until it is consumed.
- **Fix:** `next ?? takeNext() ?? '/app'`, and always clear the stored value.
- **Check:** a unit test of the precedence.

### M11. File studio: unguarded `getFile` responses can show the wrong file. PLAUSIBLE
- `src/app/files/FileDetailPage.tsx:229-245` (`load` and `refresh`) and `:286-308`: the `held` effect and the `uploads.finished` effect both call `load()`.
- There is no generation guard, unlike `useLoad`, `useFileList` and `useComments`. The component stays mounted when `$id` changes (browser back/forward between two files, or the upload pill's "Open" link).
- **Impact:** a slow answer for file A can land after file B's and show A's card and model under B's URL. The studio reducer then resets to A's `modelKey`.
- **Also:** `uploads.finished` counts *every* finished upload, thumbnail and derivative in the tab, so an unrelated upload elsewhere reloads this file and remounts the version list (`setVersionKey`).
- **Fix:** add a generation ref (or reuse `useLoad`), key the page by `id`, and filter `finished` by `targetFileId === id`.
- **Check:** a test that resolves A after B and asserts B is shown.

### M12. Pagers without a generation guard. PLAUSIBLE
- `TrashPage.tsx:56-75` (`loadMore`) and `SharedPage.tsx:40-46` (`more`) append to whatever list is current. A reload during load-more (for example after a purge) appends page 2 of the *old* query.
- `SharedPage` doesn't dedupe either, so duplicate React keys and rows are possible.
- This is the 4th and 5th copy of the same paged-list logic (`useFileList`, `ActivityPage`, `TrashPage`, `useShared`, `ProjectPage`'s activity), each with a different subset of guards.
- **Fix (model-the-domain):** one `usePagedList(operation, body)` with generation, dedupe, `loadMore`, `patch` and `remove`. Every list gets the same behaviour.
- **Check:** one test suite for the hook replaces many per-page tests.

---

## Low

### L1. No linter at all. CONFIRMED
- `package.json` has no ESLint, oxlint or Biome, so the 8 `eslint-disable-next-line react-hooks/exhaustive-deps` comments are dead.
- Rules-of-hooks, exhaustive-deps, React Compiler checks and jsx-a11y are not enforced anywhere. Several findings above (M7, M11, the stale `useCallback` dependency on the non-stable `list` object in `FilesPage.tsx:114-127`) are exactly what those rules catch.
- See "Proposed checks".

### L2. Stringly typed client API. CONFIRMED
- `src/app/api.ts:15,37`: `call<T>(operation: string)` and `json['data'] as T`.
- All 43 client operation names exist on the server today (I diffed against `src/server/http/app.ts` `operations`), but nothing enforces it, and nothing ties the response shapes together.
- **Fix:** export `type AppOperations = { listFiles: { input: …; output: FilePage }; … }` from a shared module (types only) and use `call<K extends keyof AppOperations>`.
- **Check:** the type itself.

### L3. Route params are read through casts. CONFIRMED
- `FileDetailPage.tsx:210-211` and `ProjectPage.tsx:122` use `useParams({ strict: false }) as { id: string }` and `useSearch({ strict: false }) as FileSearch`.
- `Route.useSearch()` would type this from `validateFileSearch`.
- **Fix:** `getRouteApi('/app/files/$id')`.
- **Check:** a `no-restricted-syntax` rule on `strict: false`.

### L4. Impossible states and boolean soup. Statechart candidates (pstack `statechart`)
- **`UploadItem`** (`UploadProvider.tsx:23-33`): `status` plus optional `reason`, `fileId` and `progress`. `retry` leaves a stale `reason` behind. Make it a discriminated union (`queued | uploading{progress} | done{fileId} | error{reason}`) that also carries `workspaceId` (H1).
- **`TrashPage`** (`:42-48`): `busyId`, `purging`, `emptying`, `working`, `progress` and `error` can combine in ways that make no sense, such as `working && purging`. A small machine (`idle | confirmPurge(item) | purging(item) | confirmEmpty | emptying(progress) | failed`) removes them.
- **`ShareDialog` `LinkSection`** (`:35-42`): `busy`, `passwordOn`, `password`, `passwordError`, `url`, `ends` and `error`.
- **`FileDetailPage`:** about 40 hooks. The "one sheet at a time" rule is enforced by three effects that ping-pong (`:503-516`: tool → sheet, sheet → tool, folder → tool). The tree, panel and sheet exclusivity and the `held`/`preparing` hold are a natural statechart (`studio: viewing | sheet(kind) | tool(kind) | folder`). That would also make the 1,200-line component splittable.

### L5. Tap targets under 44 px on touch. PLAUSIBLE
- The upload row's Retry button (`UploadProvider.tsx:157`, `className="h-9"` overrides `controlHeight`) and its "Open" link (`:133`, `py-2`, about 36 px) appear inside the mobile upload popover.
- **Fix:** `h-11 app:h-9` and `min-h-11 app:min-h-0`.
- **Check:** axe `target-size` in a 390 px smoke run.

### L6. The mobile drawer stays open after switching workspace from inside it. PLAUSIBLE
- `AppShell.tsx:72-76` closes the drawer only on `<a>` clicks. `onSwitch` navigates from code, so the drawer keeps covering the new page.
- **Fix:** expose `closeNav` through the `AppShell` context and call it in `onSwitch` and on menu item select.

### L7. English page titles on localized app and auth pages
- `noindexHead('Sign in' | 'Sign up' | 'Welcome' | 'Admin')` (routes/*.tsx). The tab title stays English for tr users. Low (noindex pages).

### L8. Bundle: both dictionaries ship to every non-marketing page
- The `i18n-*.js` chunk is 132 KB raw / 34 KB gzip, holding en + tr for every app screen. It loads on the mobile-first share page `/s/$token` and on auth pages, where most of it is unused.
- **Fix:** split by locale (`import('./dict.tr')` only when the locale is tr) and per area (share and auth vs studio).
- **Check:** extend the existing `size:marketing` budget script to `/s/$token` and `/sign-in`.

### L9. Small items
- **`Turnstile.tsx:31`:** if the script loads but `window.turnstile` is missing, the rejected promise is cached forever, unlike the `onerror` path. Reset `scriptPromise`.
- **`useI18n` outside a provider** (`context.tsx:68-88`) silently falls back to English. A missing provider is hidden instead of failing a test.
- **`TreePanel` search** (`studio/TreePanel.tsx:50`) runs `searchOutline` on every keystroke with no `useDeferredValue` and renders every hit. Large assemblies (thousands of nodes) will stutter.
- **`copyLink`** (`FileDetailPage.tsx:463`) puts `node` into the query string without encoding. It is safe for today's `0.1.2` paths but fragile.
- **`I18nProvider` locale detection** runs in an effect. Every app, share and auth load renders one frame in English before switching to tr. It is mostly hidden behind skeletons. These routes are `ssr: false`, so a lazy initial state would be safe.

---

## Checked and fine
- Zoom is never disabled (`__root.tsx:19`).
- Mobile inputs are ≥ 16 px (`text-lg` = 17 px below 900 px), so iOS doesn't zoom on focus.
- `controlHeight` and `IconButton` give 44 px below 900 px.
- `prefers-reduced-motion` is respected.
- No inline styles, no `any` (except the generated route tree), no raw hex outside the colour swatches and the Google logo.
- The `next` param goes through `safeNext` in `validateSearch`, so there is no open redirect.
- `/app`, `/onboarding`, `/s/$token`, auth and `/admin` are `ssr: false`, which avoids hydration mismatches from `localStorage` reads.
- The share page sends no-referrer and no-store headers.
- Marketing pages don't load the app providers (lazy `AppProviders`).
- The viewer (three.js) is lazy and client-only via `createClientOnlyFn`.
- `useLoad`, `useFileList` and `useComments` have correct latest-wins guards.
- `Button` and `Menu` implement focusable disabled-with-reason correctly.
- The Dialog relies on Radix for the focus trap and return.

---

## Top 10
1. **H1:** uploads land in the wrong workspace after a switch. Store `workspaceId` per item.
2. **H2:** sign-out failure is ignored (3 copies). One `useSignOut` that handles errors.
3. **M1:** `t()` corrupts names containing `$&` or `{x}`. Reuse `formatText`.
4. **M3:** Turkish "Kapat", "Menü" and similar defaults in UI primitives reach every locale. Make the label props required.
5. **M6:** disabled actions hide their reason on touch (bulk bar, Activity nav).
6. **M7:** Escape closes a dialog *and* the studio tool or sheet. Check `defaultPrevented` in a shared `useEscape`.
7. **M9 + M10:** invite `next` is lost with Google and overridden by stale storage.
8. **M8:** onboarding shows a blank page on load error.
9. **M4 + M5 + M2:** Turkish root 404, hard-coded English on `/tr/blog`, `lang` set to de/es/fr over English text.
10. **M11 + M12 + L4:** races in the file page and pagers. Unify into `usePagedList` / `useLoad` and model the studio and upload states as unions or statecharts.

## Proposed checks (deterministic, pstack style)
1. **Add a linter** (ESLint flat config or oxlint) to `pnpm check` with:
   - `react-hooks` (rules-of-hooks, exhaustive-deps, plus the React Compiler rules `set-state-in-render`, `refs` and `immutability`)
   - `jsx-a11y` (`no-noninteractive-element-interactions`, `control-has-associated-label`)
   - `i18next/no-literal-string` scoped to `src/app`, `src/auth`, `src/components`, `src/routes` (allowlist the brand name "VizCad")

   This turns the dead `eslint-disable` comments into real checks.
2. **`no-restricted-syntax` rules:**
   - `useParams|useSearch({ strict: false })`
   - `addEventListener('keydown'` outside `useEscape`
   - `title=` on `button` or `a` in `src/app`
   - `postAuth('/sign-out'` outside `useSignOut`
   - `.replace(new RegExp(` in `src/i18n`
3. **Types:**
   - Required label props on every UI primitive (Dialog, AppShell, SelectionBar, WorkspaceSwitcher, SidebarSearchButton).
   - A shared `AppOperations` map typing `call`.
   - `UploadItem` as a discriminated union with `workspaceId`.
4. **Tests:**
   - Upload workspace capture (H1).
   - `t()` with `$&` and `{x}` (M1).
   - Sign-out failure (H2).
   - Google `callbackURL` and `next` precedence (M9, M10).
   - Onboarding error state (M8).
   - Escape layering (M7).
   - A `usePagedList` suite (M12).
   - `html lang` matches the served dictionary (M2).
5. **Runtime smoke** (Playwright plus `@axe-core/playwright`, local dev with `?fixture=`). For each route at 320 / 390 / 1280 px, in light and dark:
   - `scrollWidth <= innerWidth`
   - axe `target-size`, `color-contrast` and `label`
   - no Turkish text when the locale is en (detect the characters ğışçöü in rendered text)
6. **Bundle budget:** extend the existing marketing size script to `/s/$token` and `/sign-in` (mobile first, D14), with a ceiling for the i18n chunk.
