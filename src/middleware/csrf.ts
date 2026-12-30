/**
 * @fileoverview CSRF protection using the double-submit cookie pattern.
 *
 * Configures `csrf-csrf` for Express 5. The double-submit pattern works by:
 * 1. Setting an `httpOnly` cookie with a CSRF hash
 * 2. Requiring the matching token in either `X-CSRF-Token` header (API) or `_csrf` body field (forms)
 *
 * In production, the cookie uses the `__Host-` prefix which enforces HTTPS,
 * `Path=/`, and no `Domain` attribute — preventing cookie injection attacks.
 * In development, the plain `csrf` name is used since `__Host-` requires HTTPS.
 *
 * @module middleware/csrf
 * @requires {@link module:config/env} - For CSRF_SECRET and NODE_ENV
 */
import { doubleCsrf } from 'csrf-csrf';
import env from '../config/env.js';

const isProduction = env.NODE_ENV === 'production';

/**
 * Configured CSRF middleware and token generator.
 *
 * - `doubleCsrfProtection` — Express middleware that validates CSRF tokens on state-changing requests
 * - `generateCsrfToken` — Function to generate a new CSRF token for a given request/response pair
 *
 * Since v4, tokens are HMAC-bound to the session ID (`getSessionIdentifier`).
 * After `req.session.regenerate()` (login) the old token becomes invalid — the
 * verify API returns a fresh token which the client stores in `window.__CSRF_TOKEN__`.
 *
 * Token extraction priority:
 * 1. `X-CSRF-Token` header (used by `fetch()` API calls from the orchestrator)
 * 2. `req.body._csrf` field (used by traditional HTML form submissions)
 */
const { doubleCsrfProtection, generateCsrfToken } = doubleCsrf({
  getSecret: () => env.CSRF_SECRET || env.SESSION_SECRET,
  // Binds tokens to the session — a token from one session is invalid in another
  getSessionIdentifier: (req) => req.session.id,
  // __Host- prefix enforces HTTPS + Path=/ + no Domain (production only)
  cookieName: isProduction ? '__Host-csrf' : 'csrf',
  cookieOptions: {
    httpOnly: true,
    sameSite: 'strict',
    secure: isProduction,
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days — match session cookie lifetime
  },
  getCsrfTokenFromRequest: (req) => {
    // Check header first (for API calls), then body (for form submissions)
    return (req.headers['x-csrf-token'] as string) ?? (req.body as Record<string, string>)?._csrf;
  },
});

export { doubleCsrfProtection, generateCsrfToken };
