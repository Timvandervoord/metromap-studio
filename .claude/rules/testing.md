---
paths:
  - "tests/**"
  - "playwright.config.ts"
  - "scripts/verify.sh"
  - "scripts/browser-core-flow.js"
  - ".env.test"
---

# Tests

`npm run verify` runs everything; `npm run verify -- maps-api shared` runs the type checks plus the test files whose
name contains one of the words. Each file gets its own temporary database and session store, so files run side by side.

- Stack: `node:test`, `node:assert/strict`, native `fetch` through `TestClient`, `tsx`. Settings in `.env.test`.
- `setup.ts` refuses a `DATABASE_URL` without "test" in it.
- A regression test must be seen failing against the old code before the fix counts as covered.
- Keep every test database and `sessions.db` outside the Nextcloud folder: the sync client races SQLite's journal
  files, which showed up as intermittent `disk I/O error` in the session-expiry test.
- Plain `npm test` still uses the shared `/tmp/metromap-test.db`. macOS clears `/tmp`; the symptom is every
  integration test cancelled ("table does not exist"). Use `npm run verify` instead of repairing it.
- `verify` runs through `tsx` and never exercises `dist/` or a real browser.
- `verify` also applies all migrations to an empty database and compares the result with `schema.prisma`.

## Browser tests

`npm run verify:browser` starts the app through `serve-test.sh` on port 3997 and drives it with Playwright. It needs
internet (Bootstrap, i18next and DOMPurify come from a CDN) and, once per Playwright version, `npx playwright install chromium`.

- Import `test` from `tests/browser/helpers.ts`: it fails a test on any console error, uncaught error or HTTP >= 400.
- `fixtures/maps/` holds maps exported by the engine of that month. Never regenerate or edit them. After a change to the
  map format, add a pair (JSON and SVG of the same map) exported by the version before the change.
- `snapshots/` pins where those maps are drawn. A difference means existing maps shift: fix the code. Only after a
  deliberate, agreed visual change: `npm run verify:browser -- --update-snapshots=all`.
- Do not run it at the same time as `verify`: both build `public/js`.

## File Structure

```text
tests/
├── helpers/
│   ├── setup.ts        # startServer() / stopServer(), port 0
│   ├── client.ts       # TestClient: cookies, CSRF extraction, JSON helpers
│   ├── auth.ts         # loginAsAlice/Bob/Admin, getCsrfToken
│   └── fixtures.ts     # Seed data: 3 orgs, 3 users, 4 maps, OTP helper
├── browser/            # Playwright, see above: old-maps, saving, station-links, line-move, app-style, interface
├── unit/
│   ├── locales.test.ts         # Same keys and placeholders in all five languages
│   ├── safe-json.test.ts       # safeJsonForScript XSS prevention (9 tests)
│   ├── auth-schemas.test.ts    # Zod email + OTP schemas (14 tests)
│   ├── email-rate-limit.test.ts # Per-email rate limiting (6 tests)
│   ├── org-service.test.ts     # parseOrgConfig, allowed email domains
│   ├── feedback-schema.test.ts # Feedback message/email validation (12 tests)
│   ├── sanitize-svg.test.ts    # DOMPurify SVG sanitization (9 tests)
│   ├── email-normalization-migration.test.ts # Duplicate-account merge migration on a temp DB (6 tests)
│   ├── mailer.test.ts          # maskEmail() for production mail logs
│   └── legacy-engine-fixes.test.ts # Engine review fixes: legend labels, export overlays, palette, zoom, undo (jsdom)
└── integration/
    ├── health.test.ts               # Global routes, redirects, org-canvas, no session for /health + static
    ├── shared-network.test.ts       # 30 anonymous users behind one IP; logged-in user unaffected by anon budget
    ├── auth-cleanup.test.ts         # cleanupAuthData(): spent codes + stale unverified accounts
    ├── multi-org-login.test.ts      # One browser, several orgs: same user keeps logins, other user doesn't
    ├── storage-quota.test.ts        # Per-user quota: own org (1 MB), cross-org counting, over-quota editing
    ├── email-domain-restriction.test.ts # allowedEmailDomains via admin form, subdomains, exemptions, verify bypass
    ├── auth-api.test.ts             # OTP API flow, session fixation, auto-reg (18 tests)
    ├── auth-pages.test.ts           # Form-based login/verify/logout (13 tests)
    ├── maps-api.test.ts             # CRUD API, share, isPublic toggle (27 tests)
    ├── maps-edge-cases.test.ts      # Partial updates, content edge cases, boundaries (24 tests)
    ├── authorization.test.ts        # Cross-org isolation, admin access (16 tests)
    ├── advanced-authorization.test.ts # Same-org non-owner, multi-org, logout (17 tests)
    ├── csrf.test.ts                 # CSRF token validation (5 tests)
    ├── shared.test.ts               # /shared/:code public maps (5 tests)
    ├── editor-pages.test.ts         # Editor rendering, thumbnails, SEO (13 tests)
    ├── admin-api.test.ts            # Org/user/map admin API (18 tests)
    ├── admin-edge-cases.test.ts     # Non-existent resources, cascades, slugs (24 tests)
    ├── admin-pages.test.ts          # Admin panel pages (14 tests)
    ├── proxy-header.test.ts         # X-Forwarded-For without trust proxy does not break the limiters
    ├── rate-limiting.test.ts        # Per-email + per-IP OTP rate limiting integration
    ├── security.test.ts             # XSS, Helmet, limits, strict schemas (21 tests)
    ├── security-edge-cases.test.ts  # Error format (API = JSON), CSP nonce, cookie flags, body limits
    ├── middleware.test.ts           # Middleware behavior (8 tests)
    ├── release-notes-admin.test.ts  # Release notes admin CRUD (12 tests)
    ├── welcome-api.test.ts          # Welcome API: release notes + recent maps (5 tests)
    └── feedback-api.test.ts         # Feedback: 503 until configured, admin form, submit, rate limit (21 tests)
```
