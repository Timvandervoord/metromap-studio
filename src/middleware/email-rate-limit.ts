/**
 * @fileoverview Per-email rate limiting for OTP requests and verification attempts.
 *
 * Uses an in-memory `Map` to track attempt counts per email address. This is
 * separate from the IP-based rate limiter (`express-rate-limit`) — it prevents
 * a single email from being flooded with OTP codes, even from multiple IP addresses.
 *
 * Four independent limits:
 * - **OTP requests** (`checkEmailRateLimit`): max 5 per email per 15 minutes
 * - **OTP requests per IP** (`checkOtpIpRateLimit`): max 100 per IP per hour, across
 *   all addresses — stops one source from mailing codes to arbitrary addresses
 * - **OTP verifications** (`checkOtpVerifyRateLimit`): max 5 per email per 15 minutes
 * - **Feedback submissions** (`checkFeedbackRateLimit`): max 30 per IP per 15 minutes
 *
 * The per-IP limits are sized for shared networks (a classroom of 20-30 people
 * behind one school IP); IPv6 addresses are grouped per subnet so rotating
 * addresses within one connection does not reset them.
 *
 * The verify limiter prevents brute-forcing 6-digit codes (1M combinations).
 * It is reset on successful verification to avoid locking out legitimate users.
 *
 * **Note:** State is lost on server restart. This is acceptable for single-instance
 * deployments. For multi-instance, replace with Redis or a shared store.
 *
 * @module middleware/email-rate-limit
 */
import { ipKeyGenerator } from 'express-rate-limit';

/** Maximum OTP request attempts per email within the rate limit window. */
const MAX_OTP_REQUEST_ATTEMPTS = 5;
/** Maximum OTP requests from one IP (any address) per {@link OTP_IP_WINDOW_MS}. */
export const MAX_OTP_REQUESTS_PER_IP = 100;
/** Window for the per-IP OTP request limit (1 hour). */
const OTP_IP_WINDOW_MS = 60 * 60 * 1000;
/** Maximum OTP verification attempts per email within the rate limit window. */
const MAX_OTP_VERIFY_ATTEMPTS = 5;
/** Maximum feedback submissions per IP address within the rate limit window. */
export const MAX_FEEDBACK_ATTEMPTS = 30;
/** Rate limit window duration in milliseconds (15 minutes). */
const WINDOW_MS = 15 * 60 * 1000;
/** Interval for cleaning up expired entries (5 minutes). */
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * A single rate limit tracking entry for one email address.
 * @property count - Number of attempts made within the current window
 * @property resetAt - Timestamp (ms) when this window expires and the counter resets
 */
interface RateLimitEntry {
  count: number;
  resetAt: number;
}

/** In-memory store for OTP request attempts, keyed by normalized email. */
const emailAttempts = new Map<string, RateLimitEntry>();
/** In-memory store for OTP verification attempts, keyed by normalized email. */
const verifyAttempts = new Map<string, RateLimitEntry>();
/** In-memory store for feedback submissions, keyed by IP address. */
const feedbackAttempts = new Map<string, RateLimitEntry>();
/** In-memory store for OTP requests, keyed by IP address. */
const otpIpAttempts = new Map<string, RateLimitEntry>();

// Periodic cleanup of expired entries to prevent unbounded memory growth.
// `.unref()` ensures this timer does not keep the process alive during shutdown.
function cleanupExpired(store: Map<string, RateLimitEntry>): void {
  const now = Date.now();
  for (const [key, entry] of store) {
    if (entry.resetAt <= now) store.delete(key);
  }
}

setInterval(() => {
  cleanupExpired(emailAttempts);
  cleanupExpired(verifyAttempts);
  cleanupExpired(feedbackAttempts);
  cleanupExpired(otpIpAttempts);
}, CLEANUP_INTERVAL_MS).unref();

/**
 * Check and increment the rate limit counter for a given key.
 *
 * Normalizes the key to lowercase + trimmed. If the current window has expired,
 * starts a new window. If the count exceeds `maxAttempts`, returns `allowed: false`
 * with the number of seconds until the window resets.
 *
 * @param store - The Map store to check against (emailAttempts or verifyAttempts)
 * @param key - The rate limit key (email address)
 * @param maxAttempts - Maximum allowed attempts within the window
 * @param windowMs - Window length in milliseconds (default 15 minutes)
 * @returns Object with `allowed` boolean and optional `retryAfterSeconds`
 */
function checkRateLimit(
  store: Map<string, RateLimitEntry>,
  key: string,
  maxAttempts: number,
  windowMs: number = WINDOW_MS,
): { allowed: boolean; retryAfterSeconds?: number } {
  const normalizedKey = key.toLowerCase().trim();
  const now = Date.now();

  const entry = store.get(normalizedKey);
  if (!entry || entry.resetAt <= now) {
    store.set(normalizedKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }

  if (entry.count >= maxAttempts) {
    const retryAfterSeconds = Math.ceil((entry.resetAt - now) / 1000);
    return { allowed: false, retryAfterSeconds };
  }

  entry.count++;
  return { allowed: true };
}

/**
 * Check whether an OTP request for the given email is allowed.
 *
 * Increments the counter on each call. Called by both the page-based
 * (`auth.controller.ts`) and API-based (`auth.api.routes.ts`) login flows.
 *
 * @param email - The email address requesting an OTP
 * @returns Object with `allowed` boolean and optional `retryAfterSeconds`
 */
export function checkEmailRateLimit(email: string) {
  return checkRateLimit(emailAttempts, email, MAX_OTP_REQUEST_ATTEMPTS);
}

/**
 * Check whether an OTP verify attempt for the given email is allowed.
 *
 * Limits brute-force attempts on 6-digit codes. With 5 attempts per 15 minutes,
 * an attacker has a 5/1,000,000 chance per window — effectively infeasible.
 *
 * @param email - The email address attempting verification
 * @returns Object with `allowed` boolean and optional `retryAfterSeconds`
 */
export function checkOtpVerifyRateLimit(email: string) {
  return checkRateLimit(verifyAttempts, email, MAX_OTP_VERIFY_ATTEMPTS);
}

/**
 * Check whether a feedback submission from the given IP address is allowed.
 *
 * Feedback is open to anonymous visitors, so the only identity available is the
 * client IP. Increments the counter on each call.
 *
 * @param ip - The client IP address (`req.ip`)
 * @returns Object with `allowed` boolean and optional `retryAfterSeconds`
 */
export function checkFeedbackRateLimit(ip: string) {
  return checkRateLimit(feedbackAttempts, ipKeyGenerator(ip), MAX_FEEDBACK_ATTEMPTS);
}

/**
 * Check whether another OTP request from the given IP address is allowed.
 *
 * Successful code requests never count towards the IP-based `authLimiter`
 * (it only counts failures), and the per-email limit is per address — so
 * without this, one source could mail login codes to any number of addresses.
 * Call it after the per-email check, so a single person hammering "resend"
 * runs into their own limit without draining the budget of a shared network.
 *
 * @param ip - The client IP address (`req.ip`)
 * @returns Object with `allowed` boolean and optional `retryAfterSeconds`
 */
export function checkOtpIpRateLimit(ip: string) {
  return checkRateLimit(otpIpAttempts, ipKeyGenerator(ip), MAX_OTP_REQUESTS_PER_IP, OTP_IP_WINDOW_MS);
}

/**
 * Reset the OTP verify rate limit for an email after successful verification.
 *
 * Called after a successful OTP verification to prevent the user from being
 * locked out on subsequent login attempts within the same window.
 *
 * @param email - The email address to reset
 */
export function resetOtpVerifyRateLimit(email: string) {
  verifyAttempts.delete(email.toLowerCase().trim());
}
