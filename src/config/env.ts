/**
 * @fileoverview Environment configuration with Zod validation.
 *
 * Loads environment variables from `.env` (via dotenv) and validates them
 * against a strict Zod schema. If any required variable is missing or invalid,
 * the process throws a `ZodError` at import time — failing fast before the
 * server starts.
 *
 * The `quiet: true` option suppresses dotenv warnings when `.env` is missing
 * (production Docker containers use real env vars, not `.env` files).
 *
 * @module config/env
 * @throws {ZodError} If environment variables fail validation at import time
 * @see .env.example — Template with all required variables
 */
import { z } from 'zod';
import dotenv from 'dotenv';

// Suppress "missing .env" warning in production (Docker uses real env vars)
dotenv.config({ quiet: true });

/**
 * Optional setting: an empty value (`KEY=` in an env file) counts as not set.
 * @param schema - Validation for a non-empty value
 */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

/**
 * Zod validation schema for environment variables.
 *
 * @property NODE_ENV - Application environment. Default: `"development"`.
 * @property PORT - HTTP server port. Default: `3000`. Coerced from string.
 * @property DATABASE_URL - SQLite connection string (e.g. `"file:./dev.db"`).
 * @property SESSION_SECRET - Secret for signing session cookies. Min 32 chars.
 * @property SOURCE_URL - Where users find the source of the running version (menu link).
 * @property ADMIN_EMAIL - Optional. This account gets the ADMIN role at startup.
 * @property CSRF_SECRET - Optional separate secret for CSRF tokens. Falls back to SESSION_SECRET.
 * @property SMTP_HOST - SMTP server hostname for OTP emails.
 * @property SMTP_PORT - SMTP port. Default: `587` (STARTTLS). Use `465` for implicit TLS.
 * @property SMTP_USER - SMTP authentication username.
 * @property SMTP_PASS - SMTP authentication password.
 * @property SMTP_FROM - Sender email address for OTP emails.
 * @property APP_URL - Public-facing base URL. Used for email links. Default: `"http://localhost:3000"`.
 * @property OTP_EXPIRY_MINUTES - OTP code validity in minutes. Default: `10`.
 * @property TURNSTILE_SITE_KEY - Cloudflare Turnstile site key (optional). Skips CAPTCHA when unset.
 * @property TURNSTILE_SECRET_KEY - Cloudflare Turnstile secret key (optional). Skips verification when unset.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32),
  CSRF_SECRET: optional(z.string().min(32)),

  // SMTP settings for OTP emails
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().min(1),
  SMTP_PASS: z.string().min(1),
  SMTP_FROM: z.email(),

  // App settings
  APP_URL: z.url().default('http://localhost:3000'),
  // AGPL section 13: people using the app over a network must be offered its source.
  SOURCE_URL: z.preprocess((value) => value || undefined, z.url({ protocol: /^https?$/ }).default('https://github.com/Timvandervoord/metromap-studio')),
  ADMIN_EMAIL: optional(z.string().trim().toLowerCase().pipe(z.email())),
  OTP_EXPIRY_MINUTES: z.coerce.number().default(10),

  // Cloudflare Turnstile (optional — skip verification if not set)
  TURNSTILE_SITE_KEY: optional(z.string()),
  TURNSTILE_SECRET_KEY: optional(z.string()),
}).superRefine((value, ctx) => {
  if (value.NODE_ENV !== 'production') return;
  // Published example values must never sign real sessions.
  for (const key of ['SESSION_SECRET', 'CSRF_SECRET'] as const) {
    if (/change-?me|generate-a-secure/i.test(value[key] ?? '')) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'still has the example value; generate one with: openssl rand -hex 32' });
    }
  }
  // The localhost fallback would end up in shared links and preview images.
  if (!process.env.APP_URL) {
    ctx.addIssue({ code: 'custom', path: ['APP_URL'], message: 'is required in production, e.g. https://metromap.example.org' });
  }
});

/**
 * Validated environment configuration singleton.
 * Parsed once at module load time. Throws `ZodError` if validation fails.
 */
const result = envSchema.safeParse(process.env);
if (!result.success) {
  console.error('[MetroMap Studio] Invalid configuration:');
  for (const issue of result.error.issues) console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}
const env = result.data;
export default env;
