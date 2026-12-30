/**
 * @fileoverview IP- and account-based rate limiters for the HTTP routes.
 *
 * Sized for shared networks: schools and companies put everyone behind one
 * public IP, and logging in is optional, so a classroom of 20-30 anonymous
 * visitors must fit inside a single IP's budget. Abuse protection for the
 * expensive parts (sending mail, guessing codes) lives in the per-email and
 * per-IP counters of `email-rate-limit.ts`, not here.
 *
 * @see ./email-rate-limit.ts
 */
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request, Response } from 'express';
import env from '../config/env.js';

const WINDOW_MS = 15 * 60 * 1000;

/** API requests per 15 min for one logged-in account, wherever it connects from. */
export const USER_API_LIMIT = 600;

/** API requests per 15 min for all anonymous visitors behind one IP together. */
export const ANON_API_LIMIT_PER_IP = 1000;

/** Shared-map page, thumbnail and copy requests per 15 min per IP. */
export const PUBLIC_PAGE_LIMIT_PER_IP = 1000;

/**
 * Failed login/verify requests per 15 min per IP. Per-email limits stop code
 * guessing; this only has to stop a single source hammering many addresses,
 * while a room full of people mistyping a code stays well below it.
 */
export const FAILED_AUTH_LIMIT_PER_IP = 100;

function ipKey(req: Request): string {
  return `ip:${ipKeyGenerator(req.ip ?? '')}`;
}

/**
 * Org-scoped API limiter. Logged-in users get their own bucket, so a busy
 * shared network never blocks someone saving their work; anonymous visitors
 * share the bucket of their IP.
 *
 * Must run after `attachOrgUser`, which sets `res.locals.user`.
 */
export const apiLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: (_req: Request, res: Response) => (res.locals.user ? USER_API_LIMIT : ANON_API_LIMIT_PER_IP),
  keyGenerator: (req: Request, res: Response) =>
    (res.locals.user ? `user:${res.locals.user.id}` : ipKey(req)),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

/** Limiter for the global, anonymous shared-map routes and org canvases. */
export const publicPageLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: PUBLIC_PAGE_LIMIT_PER_IP,
  keyGenerator: ipKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

/** Counts only failed login/verify requests (status >= 400) per IP. */
export const authLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: env.NODE_ENV === 'test' ? 1000 : FAILED_AUTH_LIMIT_PER_IP,
  keyGenerator: ipKey,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many login attempts, please try again later.' },
});
