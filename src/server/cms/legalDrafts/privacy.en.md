> **DRAFT. Not legal advice and not in force.** Prepared from how VizCad works today. The owner and a lawyer must review it, decide every `[[TO DECIDE: …]]` item and remove this notice before it can be published. The controller details below are filled in from the Settings screen when the text is published.

This policy explains what personal data VizCad processes, why, for how long, who helps us, and what rights you have.

## 1. Who is responsible

The data controller is **{{controller.name}}**, {{controller.address}}. Contact for anything about your data: {{controller.email}}.

[[TO DECIDE: EU/UK representative, if required once the company's seat is known (Q9).]]

## 2. What we process

**Account.** Name, email address, a hash of your password (never the password itself), whether your email is confirmed, the language you use, and when you signed up. If you sign in with Google: your Google account identifier, name, email address and the tokens Google returns, stored encrypted.

**Sessions.** A session record with its expiry, the workspace you last chose, and technical details your browser sends when you sign in.

**Workspaces and teams.** Workspace names, members and their roles, guests, invitations (the invited email address and who invited), projects and their access settings, and your answers to the short questions after sign-up (for example team size and what you plan to use VizCad for).

**Files.** The CAD files you upload, their names, sizes and versions, the viewing copies (GLB models) and thumbnails created from them, scene settings (part names, colours, saved views) and deleted files while they are in the trash.

**Sharing and comments.** Sharing links (with an optional password, stored only as a hash, and an expiry), who has access to what, and comments with their author and time.

**Activity log.** What happened in a workspace (for example uploads, downloads, shares, access changes) and by whom. It contains no IP address and no browser details.

**Security log.** For sign-ins, failed sign-ins, password reset requests, opened sharing links, wrong link passwords and file downloads: the time, the event, the account or link concerned, your IP address and a shortened browser identifier (user agent). Only platform administrators can see it.

**Contact form.** Your name, email address, company (optional), message and language.

**Bot and abuse protection.** When you sign up, sign in or use the contact form, Cloudflare Turnstile checks that the request comes from a person. Requests are also counted per IP address for a short time to stop abuse; these counters are not stored with your account.

We do not use advertising or tracking cookies, and we do not sell personal data.

## 3. Why, and on what legal basis

| Purpose | Data | Legal basis |
|---|---|---|
| Providing your account, workspaces, file storage, viewer, sharing and comments | account, sessions, workspaces, files, sharing, comments | performance of our contract with you |
| Keeping the service and your files secure, investigating misuse | sessions, activity log, security log, abuse counters | our legitimate interest in a secure service |
| Sending account emails (email confirmation, password reset, invitations) | name, email address | performance of the contract |
| Answering your messages | contact form | your request / our legitimate interest |
| Understanding who uses VizCad (answers after sign-up) | onboarding answers | our legitimate interest in improving the product |
| Meeting legal obligations | as required | legal obligation |

## 4. Who helps us (processors)

- **Cloudflare, Inc.** hosts VizCad: the application (Workers), the database (D1), file storage (R2), email sending, bot protection (Turnstile) and cookieless visitor statistics (Web Analytics).
- **Google LLC** only if you choose to sign in with Google.

The current list is on the [subprocessors page](/legal/subprocessors). We share data with authorities only when the law requires it.

## 5. Transfers outside your country

Cloudflare runs a global network, so your data may be processed in countries other than yours, including the United States. [[TO DECIDE: transfer mechanism, e.g. EU Standard Contractual Clauses in Cloudflare's data processing addendum, and the location of D1 and R2 data; for Turkey, the transfer basis under KVKK art. 9.]]

## 6. How long we keep data

| Data | Kept |
|---|---|
| Account and workspaces | while your account exists |
| Files and their copies | until you or the workspace delete them; deleted files stay 30 days in the trash, then they are removed |
| Activity log | 365 days |
| Security log (IP address, browser) | 90 days |
| Contact messages | 365 days |
| Sessions | until they expire or you sign out [[TO DECIDE: expired session rows (with IP and browser) are not deleted yet; add a cleanup job or state the real period]] |
| Backups | [[TO DECIDE: backup period of D1 and R2]] |

## 7. Your rights

Depending on where you live, you can ask for access to your data, a copy in a common format, correction, deletion, restriction of processing, or object to processing based on legitimate interest. You can withdraw any consent at any time. Write to {{controller.email}}. We answer within one month (within 30 days in Turkey).

You can also complain to your data protection authority (in Turkey, the Personal Data Protection Authority, KVKK). If you live in Turkey, see also our [KVKK notice](/tr/legal/kvkk).

Account deletion is not yet a button in the app: write to us and we delete your account and your personal workspace. Files in a company workspace belong to that workspace and stay there.

## 8. Security

Connections are encrypted (HTTPS). Passwords are stored only as salted hashes; Google tokens and link passwords are stored encrypted or hashed. Access to files is checked on every request. Only a few administrators can reach the systems. [[TO DECIDE: staff access to the database and storage is not logged by VizCad today; implement it or drop the claim]]

## 9. Children

VizCad is not meant for children under 16 and we do not knowingly collect their data. [[TO DECIDE: minimum age (16, or 18 for contract capacity in Turkey)]]

## 10. Changes

When this policy changes, a new version is published here with its effective date; earlier versions stay readable on this page.
