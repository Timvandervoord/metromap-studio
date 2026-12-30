---
paths:
  - "src/app.ts"
  - "src/server.ts"
  - "src/config/**"
  - "src/middleware/**"
  - "src/modules/**"
  - "src/utils/**"
  - "src/@types/**"
---

# Backend

## Express / TypeScript

- Express 5 handles async errors natively — no try/catch needed in controllers.
- `connect-sqlite3` typings incomplete — cast `new (SQLiteStore as any)(...)`.
- `req.params["id"]` is `string | string[]` in Express 5 — cast with `as string`.
- EJS has no layout system — use include-based partials. Paths are relative to current file.
- `npm run build:views` copies EJS to `dist/views/` — `tsc` does not copy non-TS files.

## Security Rules

- **XSS in `<script>` tags**: `JSON.stringify()` does NOT escape `</script>`. Always use `safeJsonForScript()` when injecting data via EJS `<%-`.
- **XSS in client-rendered HTML**: `escapeHtml()` in `map-orchestrator.ts` also escapes `"` and `'` — required
  because map titles land in attributes (`alt`, `data-map-title`). The old `textContent`→`innerHTML` trick left
  quotes alone, so a title could break out of the attribute (fixed 2026-12-17).
- **Session fixation**: Always call `req.session.regenerate()` before setting auth after login.
- **CSP nonce**: Inline `<script>` tags must have `nonce="<%= cspNonce %>"`. `scriptSrcAttr: 'unsafe-inline'` remains for legacy `onclick` handlers.
- Helmet sets `script-src-attr: 'none'` by default — must override for legacy handlers.
- `cdn.jsdelivr.net` must be in both `fontSrc` and `scriptSrc` (Bootstrap CDN loads fonts).

## Middleware Order, Sessions & Body Size

- Static files and `/health` are registered **before** body parsing, cookies and session, so they never create a
  `sessions.db` row (before 2026-12-17 every health probe and asset did). `/health` therefore sets its own
  `Cache-Control: no-store` — the page-wide no-store middleware runs later.
- JSON bodies: 100 KB everywhere, **except** `/:orgSlug/api/maps`, which parses its own 30 MB body in
  `map.api.routes.ts` **after** `requireAuth` — an anonymous caller can no longer make the server buffer 30 MB.
  A new endpoint that needs large bodies must do the same, not raise the global limit.
- Client errors (`status < 500`, e.g. the 413) are logged as one line; only server errors get a stack trace.
- Errors on `/:orgSlug/api/...` (404 handler and error handler) answer `{ error }` JSON, never the HTML error
  page — the client does `response.json()`, so HTML surfaced as "Unexpected token '<'". `apiErrorMessage()` in
  `app.ts` maps body-parser errors to readable text. Non-API paths keep the HTML page.

## Rate Limits & Shared Networks

- Login is optional, and a classroom of 20–30 students sits behind **one school IP**, so no limit may be sized
  for "one person per IP". All limits live in `middleware/rate-limits.ts` (15-minute windows):
  - `apiLimiter` (`/:orgSlug/api`): logged in → **600 per account** (`user:<id>` key, so classmates never share a
    bucket); anonymous → **1000 per IP**, shared by the whole room.
  - `publicPageLimiter`: `/shared/:code` (+ thumbnail, copy) and `/org-canvas/:slug` — 1000 per IP.
  - `authLimiter`: counts **failed** attempts only (`skipSuccessfulRequests`), 100 per IP.
  - OTP mails: 5 per address (`email-rate-limit.ts`) **plus** 100 per IP per hour (`checkOtpIpRateLimit`), checked
    after the per-address check so one address cannot burn the room's budget.
- IPv6 keys go through `ipKeyGenerator` (/56 subnet) — a raw IPv6 address is trivially rotated.
- `apiLimiter` sees `res.locals.user` because it is mounted after `attachOrgUser`; keep it there.
- Pinned by `shared-network.test.ts` (30 clients × reloads, plus "logged-in user survives an exhausted anonymous
  budget"). In-memory stores are per process, and every test file runs in its own process.

## Multi-Org Architecture

- Routes scoped under `/:orgSlug`. Static files served by `express.static()` BEFORE the org router to avoid conflicts.
- `session.orgAuth` is `Record<orgId, userId>`. Login at `/my-school` does NOT give access to `/my-lab`.
- Org config overrides: JSON in `Organization.config` → injected as `window.__ORG_CONFIG__` → applied by `mount()`.
- Custom canvas per org: `public/org-assets/<slug>/defaultCanvas.svg`, falls back to default.
- Shared maps (`/shared/:code`, `/shared/:code/copy`) are global routes: registered directly on `app`, so
  **neither `resolveOrganization` nor `attachOrgUser` runs**. Both derive their org from the map's `organizationId`
  via `applySharedMapOrgContext()` (`map.controller.ts`), which sets org config **and** `res.locals.user` through
  the shared `resolveOrgUser(session, orgId)` helper. Forgetting the user half is a real bug that shipped once: a
  visitor already logged in for that org rendered as anonymous (`window.__USER__ = null`), so saving a copy demanded
  a second login. Pinned by "Session recognition on global shared routes" in `shared.test.ts`, including a cross-org
  case (a session for another org must NOT authenticate the page).
- `resolveOrgUser()` holds the security-relevant part (user still exists, membership still valid, ADMIN bypass,
  stale `session.orgAuth` cleanup) — never re-implement it inline; anonymous visitors cost no DB query.
- Legacy redirects: `/maps/new` → 301 → `/public/maps/new`.
