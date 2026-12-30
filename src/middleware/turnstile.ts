/**
 * @fileoverview Cloudflare Turnstile CAPTCHA verification.
 *
 * Provides server-side verification of Turnstile tokens submitted by the
 * login form. When `TURNSTILE_SECRET_KEY` is not configured (development mode),
 * verification is silently skipped — returning `true` for all tokens.
 *
 * The Turnstile widget is embedded in the login modal (`editor-footer.ejs`) and
 * the standalone login page (`auth/login.ejs`). CSP allows `challenges.cloudflare.com`
 * in `scriptSrc`, `frameSrc`, and `connectSrc`.
 *
 * @module middleware/turnstile
 * @requires {@link module:config/env} - For TURNSTILE_SECRET_KEY
 * @see https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 */
import env from '../config/env.js';

/** Cloudflare Turnstile server-side verification endpoint. */
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Verify a Cloudflare Turnstile token server-side.
 *
 * Makes a POST request to Cloudflare's siteverify endpoint with the token
 * and optional client IP. Returns `true` if:
 * - Turnstile is not configured (`TURNSTILE_SECRET_KEY` is unset) — development skip
 * - The token is valid according to Cloudflare
 *
 * Returns `false` if:
 * - The token is empty or missing
 * - Cloudflare rejects the token
 * - The verification request fails (network error, timeout)
 *
 * @param token - The `cf-turnstile-response` token from the client widget
 * @param remoteIp - Optional client IP address for additional validation
 * @returns `true` if verification passed or Turnstile is disabled
 */
export async function verifyTurnstileToken(
  token: string,
  remoteIp?: string,
): Promise<boolean> {
  if (!env.TURNSTILE_SECRET_KEY) {
    return true;
  }

  if (!token) {
    return false;
  }

  try {
    const body: Record<string, string> = {
      secret: env.TURNSTILE_SECRET_KEY,
      response: token,
    };
    if (remoteIp) body.remoteip = remoteIp;

    const res = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });

    const data = (await res.json()) as { success: boolean };
    return data.success === true;
  } catch (err) {
    // Network error or timeout — fail closed to prevent CAPTCHA bypass.
    // Per-email rate limiting still allows legitimate users to retry.
    console.warn('[Turnstile] Verification unavailable, failing closed:', err);
    return false;
  }
}
