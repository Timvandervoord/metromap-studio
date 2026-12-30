---
paths:
  - "src/modules/{auth,organization,admin,feedback}/**"
  - "src/middleware/{auth,admin,organization,email-rate-limit,turnstile}.ts"
  - "src/modules/map/map.service.ts"
  - "src/utils/mailer.ts"
  - "src/views/{admin,auth}/**"
  - "prisma/**"
---

# Accounts, organizations, quota and mail

## Accounts & Email Normalization

- Emails are trimmed + lowercased in the Zod schema (`normalizedEmail()` in `auth.schemas.ts`), so every write and
  lookup uses the same spelling. Migration `20261217120000_normalize_user_emails` merged the duplicates that
  existed before: survivor = ADMIN, else most recent `lastLogin`, else oldest; maps move to the survivor,
  memberships are unioned, OTP codes of merged accounts are dropped.
- Prisma 6-era rows store dates as integer ms, Prisma 7 rows as ISO text, and SQLite sorts **every integer before
  every text**. Any raw SQL ordering by a date column must normalize with `typeof()` first (see that migration).
- `requestOtp(email)` creates only the user (the OTP needs a FK); the **org membership is created in `verifyOtp`**,
  inside the claim transaction. Requesting a code for someone else's address no longer joins them to an org.
- `cleanupAuthData()` runs at startup and hourly from `server.ts`: removes spent/expired codes and unverified
  accounts older than 24 h (`lastLogin: null`, no maps, not ADMIN, no still-valid code).
- Login goes through `startOrgSession()` (`middleware/organization.ts`): regenerate (session fixation), then
  carry over the `orgAuth` entries of the **same user** only. Before that, logging in at org B logged the same
  person out of org A. A different person logging in on the same browser still drops the previous logins.
- **Optional email domain restriction per org** — `config.allowedEmailDomains: string[]` (admin form → "Access").
  Missing/empty = open, which is the default. With a list, only those domains **and their subdomains** can log
  in; existing members and global admins are exempt, so switching it on locks nobody out. `loginRestriction()`
  (`auth.service.ts`) runs at code request (before any mail or rate-limit budget) **and** at verify, because
  codes are not bound to an org. Using the editor anonymously is unaffected. The admin form rejects an invalid
  domain as a form error — a list that silently parsed to empty would leave the org open.
- **Storage quota** — default 3 GB per user over all orgs (`DEFAULT_STORAGE_QUOTA_MB`), org-overridable via
  `config.storageQuotaMB` (admin form → "Limits"). Measured with SQLite `octet_length()` (no content loading).
  Only saves that **grow** the owner's storage are refused (403), so renaming/shrinking/deleting always works,
  also after the quota was lowered. An admin saving someone else's map is counted against the owner.
- Mail logs mask the recipient (`maskEmail()`: `t***@school.example`), and `sendMail` rethrows a flattened error
  without the address, because callers log what it throws (nodemailer errors list the rejected recipient).
  The dev-mode "would send" log still prints the full message — it never runs in production.
- The migration test (`tests/unit/email-normalization-migration.test.ts`) replays all earlier migrations on a
  temp DB with `node:sqlite`; its rows have a null prototype, so spread them before `deepEqual`.

## User Feedback

- One free-text message + optional reply address, **emailed and never stored**. `POST /:orgSlug/api/feedback`
  (`modules/feedback/`) is open to anonymous visitors, so it carries the login stack: CSRF, Turnstile (when
  configured), and `checkFeedbackRateLimit` — 30 per IP per 15 min (a classroom shares one IP), on top of `apiLimiter`.
- The destination address is **global to the installation** but stored as `config.feedbackEmail` on the org with
  `isDefault: true` (there is no global settings store). `getDefaultOrganization()` resolves the default slug once
  per process and then goes through the regular slug cache, so an admin save invalidates it for free.
  The admin form renders `#cfg_feedbackEmail` only when `organization.isDefault`; `collectConfig()` only touches
  the key when that input exists, so other orgs keep their config untouched. Server-side `validateFeedbackEmail`
  rejects a hand-pasted address on a non-default org and a malformed address as a **form error**, never a 500.
- No address configured = no feature: the route answers 503 (checked *before* the rate limiter, so probing cannot
  burn a visitor's budget) and `map.controller` passes `feedbackEnabled: false`, which drops the navbar button, the
  welcome-screen note and the modal from the DOM. The orchestrator's whole feedback section is null-safe and simply
  stays inert.
- Two entry points: the hamburger menu, and `#welcome-feedback` — a small muted line under a divider at the bottom
  of the welcome modal, deliberately styled *not* to compete with "Nieuwe kaart". Both hand over to the modal with
  the same `hide()` + 300 ms `setTimeout` pattern the other welcome buttons use (Bootstrap cannot stack modals).
- The read-only `/shared/:code` view deliberately has no feedback button (it stays strictly view-only);
  `/shared/:code/copy` renders in normal edit mode and does get it.
- Mail goes through `utils/mailer.ts`, which is also what OTP delivery uses. Outside production it **logs instead
  of sending**, so tests (and `npm run dev`) need no SMTP server and assert the API contract only.

## First Admin

- `ADMIN_EMAIL` gets the ADMIN role at every start (`ensureAdmin()`); nothing in the repo may name a real person as admin.
  Migration `20260221230000_set_admin_user` is empty on purpose: it used to do exactly that on every installation.
  `migrate deploy` ignores the changed file, but `npm run db:migrate` (`migrate dev`) on a database from before
  2026-12-30 asks to reset it. Never accept that reset: update the `checksum` in `_prisma_migrations` instead.
