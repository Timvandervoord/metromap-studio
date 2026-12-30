/**
 * @fileoverview Authentication controllers for page-based login flow.
 *
 * Handles the traditional form-based authentication flow:
 * 1. `GET /:orgSlug/auth/login` → render login form
 * 2. `POST /:orgSlug/auth/login` → validate email, send OTP, render verify form
 * 3. `POST /:orgSlug/auth/verify` → verify OTP, create session, redirect
 * 4. `POST /:orgSlug/auth/logout` → destroy session, redirect
 *
 * These controllers render EJS views with server-side redirects. The API
 * equivalent (for the in-editor login modal) is in `auth.api.routes.ts`.
 *
 * Security layers applied before reaching these controllers:
 * - CSRF protection (double-submit cookie)
 * - IP-based rate limiting (`authLimiter`: 15 req/15 min)
 * - Per-email rate limiting (5 OTP req/15 min)
 * - Cloudflare Turnstile CAPTCHA (when configured)
 * - Session regeneration after login (prevents session fixation)
 *
 * @module modules/auth/auth.controller
 * @requires {@link module:modules/auth/auth.service} - OTP generation and verification
 * @requires {@link module:middleware/email-rate-limit} - Per-email rate limiting
 * @requires {@link module:middleware/turnstile} - CAPTCHA verification
 * @requires {@link module:middleware/organization} - Session helpers
 */
import { Request, Response } from 'express';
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
import env from '../../config/env.js';

/**
 * Render the login page.
 *
 * @route GET /:orgSlug/auth/login
 * @param _req - Express Request (unused)
 * @param res - Express Response. Renders `auth/login.ejs`.
 */
export const showLogin = async (_req: Request, res: Response) => {
  res.render('auth/login', { title: 'Login' });
};

/**
 * Handle OTP request — validate email, check rate limits, verify CAPTCHA, send code.
 *
 * On success, renders the OTP verification form (`auth/verify.ejs`).
 * On failure (validation, rate limit, CAPTCHA, SMTP), re-renders the login
 * form with an error message and the entered email pre-filled.
 *
 * @route POST /:orgSlug/auth/login
 * @param req - Express Request with `req.body.email` and `req.body['cf-turnstile-response']`
 * @param res - Express Response. Renders `auth/verify.ejs` or `auth/login.ejs` with error.
 */
export const requestOtp = async (req: Request, res: Response) => {
  const result = emailSchema.safeParse(req.body);
  if (!result.success) {
    res.render('auth/login', {
      title: 'Login',
      error: result.error.issues[0].message,
      email: (req.body as Record<string, string>).email,
    });
    return;
  }

  // Verify Turnstile CAPTCHA (skip if not configured)
  const turnstileToken = (req.body as Record<string, string>)['cf-turnstile-response'] || '';
  if (!await verifyTurnstileToken(turnstileToken, req.ip)) {
    res.render('auth/login', {
      title: 'Login',
      error: 'CAPTCHA verification failed. Please try again.',
      email: result.data.email,
    });
    return;
  }

  // Optional per-org email domain restriction — refused before any mail is sent
  // or any rate-limit budget is spent
  const refusedLogin = await AuthService.loginRestriction(
    result.data.email, res.locals.organization!.id, res.locals.orgConfig,
  );
  if (refusedLogin) {
    res.render('auth/login', {
      title: 'Login',
      error: AuthService.loginRestrictionMessage(refusedLogin),
      email: result.data.email,
    });
    return;
  }

  // Check per-email rate limit
  const rateCheck = checkEmailRateLimit(result.data.email);
  if (!rateCheck.allowed) {
    res.render('auth/login', {
      title: 'Login',
      error: `Too many login attempts for this email. Try again in ${rateCheck.retryAfterSeconds} seconds.`,
      email: result.data.email,
    });
    return;
  }

  // Per-IP cap across all addresses (after the per-email check, see email-rate-limit.ts)
  const ipCheck = checkOtpIpRateLimit(req.ip ?? '');
  if (!ipCheck.allowed) {
    res.render('auth/login', {
      title: 'Login',
      error: `Too many login codes requested from this network. Try again in ${ipCheck.retryAfterSeconds} seconds.`,
      email: result.data.email,
    });
    return;
  }

  try {
    await AuthService.requestOtp(result.data.email);
    res.render('auth/verify', {
      title: 'Enter Code',
      email: result.data.email,
    });
  } catch (err) {
    console.error('OTP request failed:', err);
    res.render('auth/login', {
      title: 'Login',
      error: 'Failed to send login code. Please try again.',
      email: result.data.email,
    });
  }
};

/**
 * Handle OTP verification — validate code and create org-scoped session.
 *
 * On success: regenerates the session (prevents session fixation), sets
 * org-scoped auth via `startOrgSession()`, and redirects to `/:orgSlug/maps`.
 *
 * On failure: re-renders the verify form with an error message.
 *
 * @route POST /:orgSlug/auth/verify
 * @authentication Creates a new authenticated session on success.
 * @param req - Express Request with `req.body.email` and `req.body.code`
 * @param res - Express Response. Redirects to maps on success, re-renders verify on failure.
 */
export const verifyOtp = async (req: Request, res: Response) => {
  const result = otpSchema.safeParse(req.body);
  if (!result.success) {
    res.render('auth/verify', {
      title: 'Enter Code',
      email: (req.body as Record<string, string>).email,
      error: result.error.issues[0].message,
    });
    return;
  }

  // Check per-email verify rate limit (prevents brute-forcing 6-digit codes)
  const verifyRateCheck = checkOtpVerifyRateLimit(result.data.email);
  if (!verifyRateCheck.allowed) {
    res.render('auth/verify', {
      title: 'Enter Code',
      email: result.data.email,
      error: `Too many verification attempts. Try again in ${verifyRateCheck.retryAfterSeconds} seconds.`,
    });
    return;
  }

  // Codes are not bound to an org: re-check the restriction for this one
  const orgId = res.locals.organization!.id;
  const refusedLogin = await AuthService.loginRestriction(result.data.email, orgId, res.locals.orgConfig);
  if (refusedLogin) {
    res.render('auth/verify', {
      title: 'Enter Code',
      email: result.data.email,
      error: AuthService.loginRestrictionMessage(refusedLogin),
    });
    return;
  }

  const user = await AuthService.verifyOtp(result.data.email, result.data.code, orgId);
  if (!user) {
    res.render('auth/verify', {
      title: 'Enter Code',
      email: result.data.email,
      error: 'Invalid or expired code. Please try again.',
    });
    return;
  }

  // Reset verify rate limit on success
  resetOtpVerifyRateLimit(result.data.email);

  const orgSlug = res.locals.orgSlug || 'public';

  // New session id (prevents session fixation); keeps this user's other org logins
  try {
    await startOrgSession(req, orgId, user.id);
  } catch {
    res.render('auth/verify', {
      title: 'Enter Code',
      email: result.data.email,
      error: 'Session error. Please try again.',
    });
    return;
  }
  res.redirect(`/${orgSlug}/maps`);
};

/**
 * Handle logout — destroy the entire session and redirect to home.
 *
 * Destroys the full session (all org auth entries) and clears the session cookie.
 * Redirects to `/` which will then redirect to `/public/maps/new`.
 *
 * @route POST /:orgSlug/auth/logout
 * @param req - Express Request with session to destroy
 * @param res - Express Response. Redirects to `/`.
 */
export const logout = async (req: Request, res: Response) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid', {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
    });
    res.redirect('/');
  });
};
