/**
 * @fileoverview Authentication JSON API routes for the in-editor login modal.
 *
 * These routes are the API equivalent of `auth.routes.ts` — they handle the same
 * OTP flow but return JSON responses instead of rendering EJS pages. Used by the
 * login modal in the map orchestrator (fetch-based, no page navigation).
 *
 * Mounted under `/:orgSlug/api/auth/` via the org-scoped router in `app.ts`.
 * Rate limited by both `authLimiter` (IP-based) and per-email rate limiting.
 *
 * Security layers:
 * - CSRF token required (`X-CSRF-Token` header)
 * - Cloudflare Turnstile CAPTCHA (when configured)
 * - Per-email rate limiting (5 OTP req / 5 verify attempts per 15 min)
 * - Session regeneration after successful verification
 *
 * @module modules/auth/auth.api.routes
 * @requires {@link module:modules/auth/auth.service} - OTP generation and verification
 * @requires {@link module:middleware/email-rate-limit} - Per-email rate limiting
 * @requires {@link module:middleware/turnstile} - CAPTCHA verification
 * @requires {@link module:middleware/organization} - Session helpers
 */
import { Router, Request, Response } from 'express';
import * as AuthService from './auth.service.js';
import { emailSchema, otpSchema } from './auth.schemas.js';
import {
  checkEmailRateLimit,
  checkOtpIpRateLimit,
  checkOtpVerifyRateLimit,
  resetOtpVerifyRateLimit,
} from '../../middleware/email-rate-limit.js';
import { verifyTurnstileToken } from '../../middleware/turnstile.js';
import { startOrgSession } from '../../middleware/organization.js';
import { generateCsrfToken } from '../../middleware/csrf.js';

/** Router with `mergeParams` to access `:orgSlug` from parent router. */
export const authApiRoutes = Router({ mergeParams: true });

/**
 * POST /api/auth/login — Request an OTP code via email.
 * @param req.body.email - The user's email address
 * @returns {{ success: true }} on success, or {{ error, code, params? }} on failure; the editor translates `code`
 */
authApiRoutes.post('/login', async (req: Request, res: Response) => {
  const result = emailSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message, code: 'invalid_email' });
    return;
  }

  // Verify Turnstile CAPTCHA (skip if not configured)
  const turnstileToken = (req.body as Record<string, string>)['cf-turnstile-response'] || '';
  if (!await verifyTurnstileToken(turnstileToken, req.ip)) {
    res.status(403).json({ error: 'CAPTCHA verification failed. Please try again.', code: 'captcha' });
    return;
  }

  // Optional per-org email domain restriction — refused before any mail is sent
  // or any rate-limit budget is spent
  const orgId = res.locals.organization!.id;
  const refusedLogin = await AuthService.loginRestriction(result.data.email, orgId, res.locals.orgConfig);
  if (refusedLogin) {
    res.status(403).json({
      error: AuthService.loginRestrictionMessage(refusedLogin),
      code: 'email_domain',
      params: { domains: refusedLogin.join(', ') },
    });
    return;
  }

  // Check per-email rate limit
  const rateCheck = checkEmailRateLimit(result.data.email);
  if (!rateCheck.allowed) {
    res.status(429).json({
      error: `Too many login attempts for this email. Try again in ${rateCheck.retryAfterSeconds} seconds.`,
      code: 'too_many_attempts',
      params: { minutes: Math.ceil((rateCheck.retryAfterSeconds ?? 60) / 60) },
    });
    return;
  }

  // Per-IP cap across all addresses (after the per-email check, see email-rate-limit.ts)
  const ipCheck = checkOtpIpRateLimit(req.ip ?? '');
  if (!ipCheck.allowed) {
    res.status(429).json({
      error: `Too many login codes requested from this network. Try again in ${ipCheck.retryAfterSeconds} seconds.`,
      code: 'too_many_attempts',
      params: { minutes: Math.ceil((ipCheck.retryAfterSeconds ?? 60) / 60) },
    });
    return;
  }

  try {
    await AuthService.requestOtp(result.data.email);
    res.json({ success: true });
  } catch (err) {
    console.error('API OTP request failed:', err);
    res.status(500).json({ error: 'Failed to send login code. Please try again.', code: 'send_code' });
  }
});

/**
 * POST /api/auth/verify — Verify an OTP code and create an org-scoped session.
 * @param req.body.email - The user's email address
 * @param req.body.code - The 6-digit OTP code
 * @returns {{ success: true, user: { id, email }, csrfToken: string }} on success, or {{ error: string }} on failure
 */
authApiRoutes.post('/verify', async (req: Request, res: Response) => {
  const result = otpSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message, code: 'invalid_code' });
    return;
  }

  // Check per-email verify rate limit (prevents brute-forcing 6-digit codes)
  const verifyRateCheck = checkOtpVerifyRateLimit(result.data.email);
  if (!verifyRateCheck.allowed) {
    res.status(429).json({
      error: `Too many verification attempts. Try again in ${verifyRateCheck.retryAfterSeconds} seconds.`,
      code: 'too_many_attempts',
      params: { minutes: Math.ceil((verifyRateCheck.retryAfterSeconds ?? 60) / 60) },
    });
    return;
  }

  // Codes are not bound to an org: re-check the restriction for this one
  const orgId = res.locals.organization!.id;
  const refusedLogin = await AuthService.loginRestriction(result.data.email, orgId, res.locals.orgConfig);
  if (refusedLogin) {
    res.status(403).json({
      error: AuthService.loginRestrictionMessage(refusedLogin),
      code: 'email_domain',
      params: { domains: refusedLogin.join(', ') },
    });
    return;
  }

  const user = await AuthService.verifyOtp(result.data.email, result.data.code, orgId);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired code. Please try again.', code: 'invalid_code' });
    return;
  }

  // Reset verify rate limit on success
  resetOtpVerifyRateLimit(result.data.email);

  // New session id (prevents session fixation); keeps this user's other org logins
  try {
    await startOrgSession(req, orgId, user.id);
  } catch {
    res.status(500).json({ error: 'Session error. Please try again.' });
    return;
  }

  // CSRF tokens are bound to the session id (csrf-csrf v4) — the token embedded
  // at page render is now stale, so hand the client a fresh one
  const csrfToken = generateCsrfToken(req, res, { overwrite: true });
  res.json({ success: true, user: { id: user.id, email: user.email, role: user.role }, csrfToken });
});
