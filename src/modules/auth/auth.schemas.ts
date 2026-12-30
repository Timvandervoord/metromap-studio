/**
 * @fileoverview Shared Zod validation schemas for the authentication module.
 *
 * Used by both the page-based flow ({@link module:modules/auth/auth.controller})
 * and the API flow ({@link module:modules/auth/auth.api.routes}).
 *
 * @module modules/auth/auth.schemas
 */
import { z } from 'zod';

/**
 * An email address, trimmed and lowercased before validation.
 *
 * Accounts are keyed by address, so "Tim@x.nl" (a phone capitalising the first
 * letter) and "tim@x.nl" must be the same user. Existing rows were normalized
 * by the `20261217120000_normalize_user_emails` migration.
 *
 * @param message - Error message for a missing or malformed address
 */
function normalizedEmail(message?: string) {
  return z.string(message).trim().toLowerCase().pipe(z.email(message));
}

/** Zod schema for the email step of the login flow. */
export const emailSchema = z.object({
  email: normalizedEmail('Please enter a valid email address.'),
});

/** Zod schema for the OTP verification step. */
export const otpSchema = z.object({
  email: normalizedEmail(),
  code: z.string().regex(/^\d{6}$/, 'Code must be exactly 6 digits.'),
});
