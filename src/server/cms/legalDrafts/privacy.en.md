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

The database (Cloudflare D1) and file storage (Cloudflare R2) are set up with a location hint for Cloudflare's Eastern Europe region. A location hint is Cloudflare's best effort, not a guarantee of where the data stays. Cloudflare runs a global network, so requests and the data in them are handled by the Cloudflare location nearest to you and may be processed in other countries, including the United States. Sign-in with Google is processed by Google, also in the United States.

- **From the EU, the EEA and the UK:** these transfers are covered by Cloudflare's data processing addendum, which includes the EU Standard Contractual Clauses (and the UK addendum to them).
- **From Turkey:** transfers abroad rely on the standard contract published by the Personal Data Protection Board under KVKK art. 9. [[TO DECIDE: signing the KVKK standard contracts and notifying the Board within 5 business days, by the operating company (Q9).]]

## 6. How long we keep data

| Data | Kept |
|---|---|
| Account and workspaces | while your account exists |
| Files and their copies | until you or the workspace delete them; deleted files stay 30 days in the trash, then they are removed |
| Activity log | 365 days |
| Security log (IP address, browser) | 90 days |
| Contact messages | 365 days |
| Sessions (with IP address and browser) | deleted when you sign out; otherwise deleted 30 days after the session expires |
| Database recovery history | Cloudflare D1 keeps a point-in-time recovery history of the database for 7 days, so deleted records can be restored for up to 7 days; after that they are gone |
| Files | no backups: a file removed from storage at the end of the trash period is permanently deleted |

## 7. Your rights

Depending on where you live, you can ask for access to your data, a copy in a common format, correction, deletion, restriction of processing, or object to processing based on legitimate interest. You can withdraw any consent at any time. Write to {{controller.email}}. We answer within one month (within 30 days in Turkey).

You can also complain to your data protection authority (in Turkey, the Personal Data Protection Authority, KVKK). If you live in Turkey, see also our [KVKK notice](/tr/legal/kvkk).

Account deletion is not yet a button in the app: write to us and we delete your account and your personal workspace. Files in a company workspace belong to that workspace and stay there.

## 8. Security

Connections are encrypted (HTTPS). Passwords are stored only as salted hashes; Google tokens and link passwords are stored encrypted or hashed. Access to files is checked on every request. Access to the database and file storage is limited to a few administrators.

## 9. Children

VizCad is only for people aged 18 or over, and we do not knowingly collect data of anyone younger. If you believe a minor has created an account, write to {{controller.email}} and we delete it.

## 10. Changes

When this policy changes, a new version is published here with its effective date; earlier versions stay readable on this page.
