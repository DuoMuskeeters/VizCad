# Review 1: server security and correctness (`src/server/**`)

Branch `rewrite` at `da62096`. Read-only review. `git status` is still clean. I verified findings by reading the code. I did not run vitest, because its cache writes into the repo. For one check I built a scratch SQLite database outside the repo from `drizzle/*.sql` and ran `EXPLAIN QUERY PLAN` against it.

## Summary

I found **no critical or high findings.** The security core holds up well:
- `decidePermission` is the single permission gate.
- Every program checks `requireMembership`, then `workspaceOfFile`, then `openFile`, all scoped to the workspace. I found no cross-workspace IDOR.
- Guarded `runBatch` writes re-check role and state at write time.
- Share tokens are looked up by SHA-256 digest. Proof cookies use HMAC and are bound to the link's revision.
- Read and mutation requests go through CSRF and Fetch-Metadata gates.
- Delivery responses carry `CSP: sandbox`, `nosniff`, CORP and attachment headers.
- The markdown sanitizer is applied when content is saved.
- JSON-LD escaping is correct.
- The STATUS mapping is exhaustive and logs only the error tag.

The findings below are mostly:
- operational robustness: cron jobs and orphaned R2 objects,
- cost and availability: full table scans and unthrottled delivery,
- a few policy gaps.

Severity uses the requested scale. Status is CONFIRMED (mechanism verified in code or a query plan) or PLAUSIBLE (mechanism is real, but the trigger depends on data or ops conditions I could not check).

---

## Findings

### F1. R2-key reference checks scan all of `files` and `file_versions` inside write batches (MEDIUM, CONFIRMED)

**Where**
- `src/server/programs/storageCleanup.ts:24-30`: `referenced()`, used by every drain at `:63`.
- `src/server/programs/trash.ts:112-119`: the `purgeOne` `NOT EXISTS` clauses.

**Cause.** These columns have no index:
- `files.thumbnailR2Key` and `files.derivativeR2Key`
- `file_versions.r2Key`, `file_versions.thumbnailR2Key` and `file_versions.derivativeR2Key`

The only index is `files_r2Key_unique`. Because the conditions are `OR`s across those columns, SQLite cannot use the index. `EXPLAIN QUERY PLAN` on the migrated schema returns `SCAN files` and `SCAN file_versions` for the `referenced()` query.

**Failure scenario**
- The daily `purgeExpiredTrash` handles up to 200 files. Each file has up to 6 keys, and each key's `NOT EXISTS` scans both tables in full. That scan runs inside a **write batch**. D1 is single-writer, so every user write waits while it runs.
- The hourly drain repeats the scan for each queued key.
- Each thumbnail replacement queues the old key, so its drain also pays the full scan.
- Once production holds tens of thousands of files and versions, this means:
  - millions to billions of rows read per month (billed),
  - multi-second write locks during the cron,
  - eventually, D1 query time limits that fail the purge.

**Fix.** Add a backward-compatible migration that only creates indexes. Partial indexes keep them small, and SQLite then uses a MULTI-INDEX OR:
```sql
CREATE INDEX files_thumbnail_r2key_idx ON files(thumbnailR2Key) WHERE thumbnailR2Key IS NOT NULL;
CREATE INDEX files_derivative_r2key_idx ON files(derivativeR2Key) WHERE derivativeR2Key IS NOT NULL;
CREATE INDEX file_versions_r2key_idx ON file_versions(r2Key);
CREATE INDEX file_versions_thumbnail_r2key_idx ON file_versions(thumbnailR2Key) WHERE thumbnailR2Key IS NOT NULL;
CREATE INDEX file_versions_derivative_r2key_idx ON file_versions(derivativeR2Key) WHERE derivativeR2Key IS NOT NULL;
```

**Check.** Add a query-plan test on `Db.memory`. Export the hot statements (`referenced`, the `purgeOne` insert, `loadByToken`, the session lookup, the guard subqueries) and assert that `EXPLAIN QUERY PLAN` never shows `SCAN files`, `SCAN file_versions`, `SCAN member` or `SCAN file_access`. Each new hot query then gets the same check.

---

### F2. `putThumbnail` writes to R2 before D1 has any record of the key (LOW to MEDIUM, CONFIRMED mechanism)

**Where.** `src/server/programs/delivery.ts:267`: `storage.put(...)` runs before the batch at `:269`. The cleanup at `:277-283` is a `tapError`, so it only runs if the batch returns an error.

**Failure scenario.** The isolate dies after the put succeeds but before or during the batch. Causes include CPU-limit exceeded, a deploy evicting the isolate, a client abort combined with eviction, or an OOM. The `.thumb` object is then never referenced and never queued, so nothing will ever delete it. It sits under the workspace's prefix, so it also survives workspace or file purge.

The same order appears in `src/server/programs/cms/assets.ts:205` and `:272`. Those keys are under `blog/`, which cleanup never deletes, so the only harm there is leaked storage.

Uploads already follow the right order: the D1 session row is written before the presign.

**Fix.** Queue the key first:
1. Call `enqueueDeletion(d, key, 'purged', now)` with `notBefore = now + 15 min`.
2. Then `put`.
3. Then the batch.

If the batch commits, the drain's `referenced()` check later drops the queue row without touching R2. If it never commits, the drain deletes the orphan. The `tapError` branch then becomes redundant.

**Check.** Make this a type-level rule. `Storage.put` takes a branded `QueuedKey` that only `reserveKey(d, key, …)` can create, and `reserveKey` writes the queue row. A direct `put(stringKey)` then fails type checking. A cheaper fallback is a source-scan test: every `storage.put(` in `src/server/programs/**` must have `reserveKey` earlier in the same function.

---

### F3. Cron failures are not isolated: one file can block the daily trash purge, and one defect skips later jobs (LOW to MEDIUM, PLAUSIBLE trigger)

**Where**
- `src/server/programs/trash.ts:280`: `purgeOne(...)` catches only `WriteConflict`.
- `src/server/programs/cron.ts:18-22`: `job()` uses `Effect.catch`, which catches typed errors only.
- `src/server/http/entry.cron.ts:9`: `Effect.runPromise` rejects on a defect.

**Failure scenario**
1. Candidates are sorted oldest first (`:268`). Suppose one file hits a persistent `DbError`. Possible causes: a production-only legacy table with a non-cascading FK to `files`, a constraint on a `storage_deletions` value, or a malformed legacy row. The `DbError` escapes the loop and fails the whole `purgeExpiredTrash` job. The next day the same file is first again. Retention then stops for **every** workspace, which breaks the privacy policy's retention promise and means storage is never freed.
2. A defect in any job aborts the rest of that cron tick. Examples: an unexpected throw in a mapper, or a `JSON.stringify` on a `BigInt` summary. If `purgeExpiredTrash` dies, `pruneAccessLog`, `pruneSecurityLog`, `pruneContactMessages` and `pruneExpiredSessions` do not run that day.

**Fix**
- In the purge loop, catch every error for each file, log it with the tag and file id, and continue. Optionally record an attempt counter so a poisoned file stops being retried first.
- In `job()`, add `Effect.catchCause(...)` and log `Defect`.
- Apply the same per-item isolation to the `retryContactEmails` loop and to the drain loops.

**Check**
- Add a `Db.memory` test that seeds a blocking row (a temp table with a RESTRICT FK to one expired file). Assert that the other expired files are still purged.
- Add a `runCron` test in which the first job dies, and assert that the next job still runs.
- Add an `eachIsolated` helper and a lint or grep rule that cron loops use it.

---

### F4. The link-wide password counter lets a few IPs lock legitimate visitors out of a link (LOW, CONFIRMED)

**Where**
- `src/server/programs/shareLinks.ts:186`: `linkPasswordLink`, keyed on the token digest only.
- `src/server/services/AppConfig.ts:75`: 30 attempts per 15 minutes.

**Failure scenario.** An attacker who knows a password-protected link's token uses 3 IPs, each staying under its own limit of 10 per IP and link. Together they make 30 attempts per 15 minutes. After that, everyone who opens the link gets 429 for the rest of each window, including the intended recipient with the right password.

Two side issues:
- The counter is incremented before the link loads (`:186-187`). Visitors who already hold a valid proof, or who open a link without a password, still use up the shared budget.
- Turnstile is already part of this flow (`CAPTCHA_AFTER_LINK_FAILURES`) and is the better answer at the link-wide level.

**Fix**
- Count failures, not attempts, for the link-wide bound.
- Above the link-wide threshold, require Turnstile instead of returning 429.
- Keep a much higher hard cap, such as 300 per 15 minutes, as a last resort.

**Check.** Add a test in which three IPs exhaust the counter, then assert that a fourth visitor who passes Turnstile with the right password still gets the proof.

---

### F5. Share-link delivery GETs have no rate limit (LOW, CONFIRMED)

**Where.** `src/server/programs/shareLinks.ts`:
- `:220-240`: `deliverLinkSource` (content and preview)
- `:252`: `deliverLinkModel`
- `:297`: `deliverLinkThumbnail`

Only `linkOpen` (`:146`) and `linkScene` (`:280`) are rate limited. Routing is in `src/server/http/share.ts:66-69`.

**Failure scenario.** Anyone holding a public download link, or anyone it was forwarded to, can loop Range requests. Each request costs:
- a D1 join read (`loadByToken`),
- a D1 write batch (`recordDelivery`, `audit.ts:52-62`, which is `INSERT OR IGNORE` but still a write on the single writer),
- an R2 GET (a Class B operation).

Rotating IPs also adds one `security_log` row per IP per window. Guessing tokens is not feasible (256-bit tokens; legacy tokens are 32 alphanumerics), so the impact is cost and availability only.

**Fix.** Add a `linkDeliver` action with limits per IP (for example 600 per 15 minutes) and per link, and call it in all three paths before `loadByToken`. Optionally skip the audit write when this window's audit id already exists (read before write).

**Check.** Add a table-driven test over the public route table (`share.ts`, contact, auth): with a spy `RateLimit` layer, each unauthenticated endpoint must register at least one `hit` before any D1 or R2 call. A new public route without a limit then fails the test.

---

### F6. Suspended users' pending guest invites keep granting access; the inviter re-check fakes `emailVerified` (LOW, PLAUSIBLE, partly a policy question)

**Where**
- `src/server/programs/guests.ts:154` builds the inviter `Caller` with `emailVerified: true` hard-coded and checks no account status.
- No program revokes a suspended user's share links or invitations. A grep for `banned` or `suspended` in `src/server/programs` finds nothing. Suspension is enforced only in `readCaller` (`src/server/http/session.ts:13`).

**Failure scenario.** A workspace admin is banned at the platform level. Their pending guest invitations still accept, and `guestGrantDecision` passes because the admin's membership and role are unchanged. Their active share links also keep serving files.

This may be intended (links belong to the workspace). If so, write it down. If not, it is a gap.

**Fix.** Either:
- in guest acceptance and in share-link `decide`, join the creator's `user.banned` / `banExpires` and refuse when suspended, or
- add a `suspendUser` program that revokes links and invitations in one guarded batch.

Use the inviter's real `emailVerified`, as `invitations.ts:58` does.

**Check.** Add two tests: a suspended inviter must yield `InvitationUnavailable`, and a link created by a suspended user must yield `LinkUnavailable`, or a test that pins the opposite decision with a comment pointing to the decision doc.

---

### F7. Accepting a guest invitation can downgrade or shorten an existing grant (LOW, CONFIRMED, product correctness)

**Where.** `src/server/programs/guests.ts:189-201`: `onConflictDoUpdate` overwrites `level` and `expiresAt` on `file_access` and `project_access`.

**Failure scenario.** A guest holds a permanent `edit` grant from inviter A. Inviter B sends a `view` invitation that expires in 7 days, and the guest accepts it. The guest is now `view` and loses access in 7 days.

`AlreadyHasAccess` exists, but is checked only for `source === 'uploader'` (`access.ts:124`). A grant can also land between sending and accepting.

**Fix.** Merge monotonically in SQL: keep the higher level, and keep `NULL` or the later of the two expiry dates. Alternatively, refuse with `AlreadyHasAccess` when the existing grant is at least as strong.

**Check.** Add a test that accepting a weaker invitation never lowers level or expiry. Add a shared `mergeGrant` SQL helper that both the grant and accept paths must use.

---

### F8. The "shared with me" and "shared by me" lists can stop paginating early (LOW, CONFIRMED)

**Where.** `src/server/programs/sharedFiles.ts:46-63` and `:100-117`.

**Failure scenario.** The query fetches `limit+1` rows and then filters them in JS with `decidePermission`. If every row of a page is filtered out, `last` is `undefined`, so `nextCursor` is `null` even though more rows exist. Later shares never show up. One example: a run of grants on files inside projects the caller can no longer view.

**Fix.** Take the cursor from the last **scanned** row, `rows[limit-1]`, when `rows.length > limit`. Build the page from accepted rows among `rows[0..limit-1]` only. Or loop until the page is full.

**Check.** Add a property test (fast-check over `Db.memory`): concatenating all pages must equal the unpaginated filtered list, for any filter pattern.

---

### F9. The session cookie uses the `__Secure-` prefix and the first match wins, so a sibling subdomain can toss a cookie (LOW, PLAUSIBLE)

**Where**
- `src/server/services/sessionCookie.ts:13`: the cookie name is `__Secure-…session_token`, not `__Host-`.
- `src/server/services/sessionCookie.ts:35-43`: `readCookie` returns the first match.

**Failure scenario.** A host on any subdomain of `viz-cad.com` sets `__Secure-…session_token` with `Domain=.viz-cad.com; Path=/api`. For staging, the equivalent is any Worker on the same `*.workers.dev` account subdomain. Browsers send longer-path cookies first, so `readCookie` picks the attacker's cookie:
- If the attacker plants their own **valid** signed session, the victim silently acts as the attacker. This is login CSRF: the victim's uploads land in the attacker's workspace.
- If the cookie is junk, the victim is logged out.

This requires control of a subdomain, which is unlikely today.

**Fix**
- Refuse requests that carry more than one session cookie with the same name (treat them as no session).
- At cutover, consider moving to a `__Host-` name through better-auth's cookie name option. That logs everyone out once, so plan it.

**Check.** Add a unit test: a `Cookie` header with two session cookies must produce `Option.none()` in `find()`.

---

### F10. `Auth.setActiveWorkspace` does not check membership itself (LOW, CONFIRMED, latent)

**Where.** `src/server/services/Auth.live.ts:259-281`. It checks only that the organization exists and is not archived.

**Failure scenario.** None today. The only caller, `workspaces.ts:128`, runs `canSelect` first, and reads re-check at `workspaces.ts:139`. A future caller could skip the check, for example an "accept invite, then switch" path or an admin tool, and store a foreign workspace id on the session. Reads would ignore it, but the service contract is weaker than its name suggests.

**Fix.** Either:
- accept a branded `SelectableWorkspaceId` that only `canSelect` returns, or
- write the update as `UPDATE session SET … WHERE id = ? AND EXISTS (SELECT 1 FROM member WHERE organizationId = ? AND userId = session.userId)`.

**Check.** The branded type: a call with a raw string then fails type checking.

---

### F11. `GET /api/auth/get-session` returns a suspended account's session (LOW, CONFIRMED)

**Where.** `src/server/services/Auth.live.ts:226-236`.

**Failure scenario.** A banned user's existing cookie still gets a session with user data from `get-session`. The client shows the signed-in shell, and every app call then returns 401 through `readCaller`. The result is a confusing UI. No data leaks beyond the user's own profile.

**Fix.** When `accountStatus !== 'active'`, answer with a `null` session. Optionally also delete the session row.

**Check.** Add a test: a suspended session gets a `null` body from `get-session`.

---

### F12. Blog image HEAD requests open the R2 body and never cancel it (LOW, CONFIRMED)

**Where.** `src/server/http/blogImage.ts:36-49`. `storage.get` opens the stream, and the HEAD response drops it. Delivery already has `discard()` for this case (`delivery.ts:34`).

**Failure scenario.** Every HEAD request (crawlers, link checkers) leaves an unread R2 stream until garbage collection. The runtime may warn, and each one holds a subrequest connection. Each HEAD also costs a billed Class B read that a `head()` call would avoid.

**Fix.** For HEAD, use `storage.head(key)`, or `discard(body)` before responding. While there, answer `If-None-Match` with 304, since the response already has a strong ETag.

**Check.** Make the memory `Storage` layer track open bodies, and have tests assert that none are left open when a handler returns.

---

## Notes (not defects; for the cutover checklist)

- **Legacy app on the migrated DB.** The backfill is the cutover script's job, not a migration. The RESTRICT FKs to `files`, the `user_delete_guard_author` trigger and the `files_project_workspace_*` triggers only bite once new-app rows exist. Any file the legacy app inserts after the backfill gets `workspaceId` `NULL`: the new app cannot see it, and the purge skips it. The runbook must freeze legacy writes before the backfill starts.
- **Production crons are empty by design** (`wrangler.jsonc:92`, checked by `scripts/wranglerCrons.test.ts`). The cutover must fill them in. Otherwise the storage drain, trash purge, session prune, contact retries and the cache purge queue never run.
- **Legacy files with `status` `pending` or `failed`.** After backfill these could receive grants or guest invites. `access.ts` does not filter on `status`, while `sharedFiles` and `delivery` do. That is harmless, because delivery needs a ready version, but it is inconsistent.

## Checked and fine (no finding)

- **Workspace scoping:** every file and project program resolves the workspace from the row and scopes every query by `workspaceId`. Hidden reasons map to 404.
- **Guarded batches:** `runBatch`/`guard` turn CHECK failures into `WriteConflict`. `stillRole` and `projectStill` re-check at write time. Trash, move and access-mode changes revoke links, invites and grants in the same batch.
- **Share links:**
  - The digest lookup is backed by a unique index.
  - Tokens are encrypted at rest with an AAD binding to link and workspace.
  - Passwords use PBKDF2 with a constant-time comparison.
  - The proof cookie is `__Host-` and HMAC'd over link, revision and expiry, so a revision bump invalidates it.
  - Responses send `no-referrer`.
- **Uploads:** the presign binds length, type and `If-None-Match`. Completion re-checks HEAD, ETag, signature and quota inside the guard.
- **Storage deletion:** D1 first, R2 second. Referenced and `blog/` keys are never deleted. `notBefore` covers live upload URLs.
- **CSRF and request gates:** method, trusted Origin (`TRUSTED_ORIGINS` is parsed to exact origins), `Sec-Fetch-Site`, JSON content type and a 16 KiB body cap.
- **Turnstile:** checks action and hostname.
- **Durable Object rate limiter:** fails closed and is atomic per input gate.
- **better-auth:** endpoints go through an allowlist. `idToken` in the request body is rejected (`onExcessProperty: 'error'`). Account linking is off. The session hook blocks banned users. Organization creation goes only through the app.
- **Errors:** `respond.ts` has an exhaustive STATUS record, logs only tag, operation and request id, and turns defects into a fixed 500.
- **Rendering:** markdown is rendered and sanitized at save time with only https, mailto and relative links. `dangerouslySetInnerHTML` is used only for that output. JSON-LD escapes `<`, `>`, `&`, U+2028 and U+2029. Contact fields block CR/LF.
- **Redirects:** both use `url.origin` plus a fixed or normalized path. `/en//evil.com` is collapsed, so there is no open redirect.
- **Edge cache:** the key is host, path and build id. A miss renders a stripped request (no cookies, no query). `Set-Cookie` and non-200/301 responses are never stored.
- **Blog images:** the key must start with `blog/` and cannot contain dot segments or backslashes. Non-raster types get `CSP: sandbox` and `nosniff`.
- **Timestamps:** consistently Unix seconds, including guest expiry and `liveGuestScope`.

---

## Top 10 (priority order)

1. **F1**: index the R2-key columns (migration that only adds indexes). This is cost and availability for every user once data grows, and the fix is cheap.
2. **F3**: per-item and per-job failure isolation in cron (`catchCause` in `job()`, per-file catch in the purge).
3. **F2**: reserve the key in D1 before `storage.put` for thumbnails (and CMS assets).
4. **F5**: a rate limit on the share-link delivery GETs.
5. **F4**: the link-wide password bound should require Turnstile instead of returning 429, and count failures only.
6. **F6**: decide and enforce what a suspended user's invites and links do; use the inviter's real `emailVerified`.
7. **F7**: guest acceptance must never lower an existing grant.
8. **F8**: shared-list pagination should take the cursor from the last scanned row.
9. **F9**: refuse duplicate session cookies; plan a `__Host-` name at cutover.
10. **F10, F11**: a capability type for `setActiveWorkspace`; a `null` `get-session` answer for suspended accounts. (F12 is housekeeping.)

## Proposed structural checks

1. **Query-plan test** (`Db.memory`): hot SQL statements are exported. `EXPLAIN QUERY PLAN` must contain no `SCAN` on `files`, `file_versions`, `member`, `file_access` or `share_links`. Catches F1 and future missing indexes.
2. **`QueuedKey` brand on `Storage.put`**: only `reserveKey()` creates one, and it writes the deletion-queue row first. A put with no D1 record cannot compile. Catches F2 and every future put site.
3. **`job()` with `catchCause` plus an `eachIsolated` helper** for cron loops, and a test that seeds one poisoned row and asserts the rest still complete. Catches F3.
4. **Rate-limit coverage test** over the public route tables (`share.ts`, contact, auth). A spy `RateLimit` must record a hit before any Db or Storage call. New public routes fail closed. Catches F5.
5. **FK introspection test**: run `pragma foreign_key_list` on every table. Every FK to `files` must be `CASCADE` or appear in `purgeOne`'s explicit deletes, and likewise for `user` and the account-deletion path. Guards F3's poisoned-row cause and future tables.
6. **Pagination property test** (fast-check) for `listSharedWithMe`, `listSharedByMe` and the other cursor lists: concatenated pages equal the unpaginated filtered list. Catches F8.
7. **Monotonic grant merge**: one `mergeGrant` SQL helper, with a test that no accept or grant path lowers level or expiry. Catches F7.
8. **Duplicate cookie test**: two session or proof cookies with the same name produce no session or proof. Catches F9.
9. **Capability brands** for privileged service calls (`SelectableWorkspaceId` and similar), minted only by the deciding program. Catches F10.
10. **Open-body tracker** in the memory `Storage` layer: tests fail if a handler returns while an R2 body it opened is neither returned nor cancelled. Catches F12.
11. **Suspended-actor tests**: a suspended creator or inviter must be refused, or the opposite decision pinned with a pointer to the decision doc. Catches F6 and F11.
