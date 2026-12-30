/**
 * @fileoverview Authentication service — OTP generation, delivery, and verification.
 *
 * Implements passwordless authentication using 6-digit One-Time Password codes.
 * The flow is:
 * 1. `requestOtp(email)` — find/create user, generate code, send via email
 * 2. `verifyOtp(email, code, orgId)` — validate code using constant-time comparison,
 *    then join the organization
 * 3. `cleanupAuthData()` — hourly: drop spent codes and accounts that never verified
 *
 * Organization membership is only created once the code is verified: anyone can
 * request a code for any address, and that alone must not make the address a
 * member. Emails arrive here already trimmed and lowercased (auth.schemas.ts).
 *
 * **Security design:**
 * - OTP codes are stored as SHA-256 hashes (never plaintext)
 * - Verification uses `crypto.timingSafeEqual` to prevent timing attacks
 * - Previous unused codes are invalidated when a new one is requested
 * - In development, codes are logged to console instead of sent via email
 *
 * @module modules/auth/auth.service
 * @requires {@link module:config/db} - Prisma client for User and OtpCode models
 * @requires {@link module:config/env} - OTP settings
 * @requires {@link module:utils/mailer} - Shared SMTP transport (dev mode logs instead of sending)
 */
import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import env from '../../config/env.js';
import { sendMail } from '../../utils/mailer.js';
import { emailMatchesDomains, getAllowedEmailDomains } from '../organization/organization.service.js';

/**
 * Generate a 6-digit OTP code.
 * @returns A random 6-digit string
 */
function generateOtpCode(): string {
  return crypto.randomInt(100000, 999999).toString();
}

/**
 * Hash an OTP code with HMAC-SHA-256 for secure storage.
 * Uses a keyed HMAC to prevent precomputation of all 900,000 possible hashes.
 * @param code - The plaintext 6-digit OTP code
 * @returns Hex-encoded HMAC-SHA-256 hash
 */
function hashOtpCode(code: string): string {
  return crypto.createHmac('sha256', env.SESSION_SECRET).update(code).digest('hex');
}

/** How long an account that never verified a code is kept before cleanup (24 hours). */
export const UNVERIFIED_USER_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Whether an address may log in to an organization.
 *
 * Organizations are open unless their config lists `allowedEmailDomains`.
 * With a list, the address must be in one of those domains — except for
 * people who already have access: existing members (added before the
 * restriction, or by an admin) and global admins, so turning the setting on
 * never locks anybody out who was already in.
 *
 * Checked when a code is requested AND when it is verified: codes are not
 * bound to an organization, so a code requested at an open org could
 * otherwise be entered at a restricted one.
 *
 * @param email - Normalized email address
 * @param organizationId - The organization being logged in to
 * @param orgConfig - That organization's parsed config
 * @returns `null` when allowed, otherwise the allowed domains (for the error message)
 */
export async function loginRestriction(
  email: string,
  organizationId: string,
  orgConfig: Record<string, unknown> | undefined,
): Promise<string[] | null> {
  const domains = getAllowedEmailDomains(orgConfig);
  if (domains.length === 0 || emailMatchesDomains(email, domains)) return null;

  const user = await prisma.user.findUnique({
    where: { email },
    select: { role: true, memberships: { where: { organizationId }, select: { id: true } } },
  });
  if (user && (user.role === 'ADMIN' || user.memberships.length > 0)) return null;
  return domains;
}

/**
 * User-facing error for a refused address.
 * @param domains - The allowed domains returned by {@link loginRestriction}
 * @returns Error message naming the domains that are accepted
 */
export function loginRestrictionMessage(domains: string[]): string {
  return `This organization only accepts email addresses from: ${domains.join(', ')}.`;
}

/**
 * Find or create a user by email, then send an OTP code.
 *
 * Performs three steps:
 * 1. Upsert the user record (create if new email, no-op if existing) — the
 *    code row needs a user to belong to; never-verified users are removed
 *    by {@link cleanupAuthData}
 * 2. Invalidate any existing unused OTP codes for this user
 * 3. Generate a new 6-digit code, store the SHA-256 hash, and deliver the plaintext
 *
 * In development mode (`NODE_ENV !== 'production'`), the code is logged to console
 * instead of being sent via SMTP.
 *
 * @param email - The user's email address, already normalized by the schema
 * @returns The user record (existing or newly created)
 * @throws {Error} If SMTP delivery fails in production
 */
export async function requestOtp(email: string) {
  // Find or create the user
  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email },
  });

  // Generate new OTP and store hashed (atomic: invalidate old + create new)
  const code = generateOtpCode();
  const expiresAt = new Date(Date.now() + env.OTP_EXPIRY_MINUTES * 60 * 1000);

  await prisma.$transaction([
    prisma.otpCode.updateMany({
      where: { userId: user.id, used: false },
      data: { used: true },
    }),
    prisma.otpCode.create({
      data: {
        code: hashOtpCode(code),
        expiresAt,
        userId: user.id,
      },
    }),
  ]);

  // Outside production sendMail() logs the message instead of delivering it
  await sendMail({
    to: email,
    subject: 'MetroMap Studio — Your login code',
    text: `Your login code is: ${code}\n\nThis code expires in ${env.OTP_EXPIRY_MINUTES} minutes.`,
    html: `
      <h2>MetroMap Design Studio</h2>
      <p>Your login code is:</p>
      <h1 style="font-size: 32px; letter-spacing: 8px; font-family: monospace;">${code}</h1>
      <p>This code expires in ${env.OTP_EXPIRY_MINUTES} minutes.</p>
    `,
  });

  return user;
}

/**
 * Verify an OTP code for a given email address.
 *
 * Hashes the submitted code and compares it against all valid (unused, not expired)
 * OTP records for the user. Uses `crypto.timingSafeEqual` to prevent timing
 * side-channel attacks that could reveal whether a partial code match exists.
 *
 * On successful verification:
 * - Marks the OTP record as `used: true`
 * - Updates `user.lastLogin` to the current timestamp
 * - Joins the organization (auto-join on first login per org)
 *
 * @param email - The user's email address, already normalized by the schema
 * @param code - The plaintext 6-digit OTP code to verify
 * @param organizationId - The organization the user is logging in to
 * @returns The user record if the code is valid, `null` if invalid/expired/unknown
 */
export async function verifyOtp(email: string, code: string, organizationId: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    // Dummy hash comparison to prevent timing-based user enumeration
    const dummy = Buffer.from(hashOtpCode('000000'));
    crypto.timingSafeEqual(dummy, dummy);
    return null;
  }

  // Fetch all valid (unused, not expired) OTP records for this user
  const otpRecords = await prisma.otpCode.findMany({
    where: {
      userId: user.id,
      used: false,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  });

  // Compare submitted code hash against stored hashes using timingSafeEqual
  const submittedHash = Buffer.from(hashOtpCode(code));
  let matchedRecord: (typeof otpRecords)[number] | null = null;

  for (const record of otpRecords) {
    const storedHash = Buffer.from(record.code);
    if (
      submittedHash.length === storedHash.length &&
      crypto.timingSafeEqual(submittedHash, storedHash)
    ) {
      matchedRecord = record;
      break;
    }
  }

  if (!matchedRecord) return null;

  // Atomically claim the OTP — only succeeds if still unused (prevents TOCTOU race)
  const claimed = await prisma.$transaction(async (tx) => {
    const { count } = await tx.otpCode.updateMany({
      where: { id: matchedRecord.id, used: false },
      data: { used: true },
    });
    if (count === 0) return false; // Another request already claimed this OTP

    await tx.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });
    await tx.organizationMember.upsert({
      where: { userId_organizationId: { userId: user.id, organizationId } },
      update: {},
      create: { userId: user.id, organizationId },
    });
    return true;
  });

  if (!claimed) return null;

  return user;
}

/**
 * Remove spent login codes and accounts that never verified one.
 *
 * Runs hourly (scheduled in `server.ts`). A code request creates a user row
 * before the mailbox is proven, so unverified rows would otherwise pile up.
 * A user is only removed when it has never logged in, is older than
 * {@link UNVERIFIED_USER_TTL_MS}, owns no maps, is not an admin and has no
 * code that is still valid (someone mid-login with an old, never-verified
 * account must not lose it between requesting and entering the code).
 *
 * @returns Number of removed codes and users
 */
export async function cleanupAuthData(): Promise<{ codes: number; users: number }> {
  const now = new Date();

  const codes = await prisma.otpCode.deleteMany({
    where: { OR: [{ used: true }, { expiresAt: { lt: now } }] },
  });

  const users = await prisma.user.deleteMany({
    where: {
      lastLogin: null,
      role: { not: 'ADMIN' },
      createdAt: { lt: new Date(now.getTime() - UNVERIFIED_USER_TTL_MS) },
      maps: { none: {} },
      otpCodes: { none: { used: false, expiresAt: { gt: now } } },
    },
  });

  return { codes: codes.count, users: users.count };
}

/**
 * Give the configured address the ADMIN role, creating the account when needed.
 * This is how a new installation gets its first admin: the owner of the address
 * still has to log in with an emailed code. Removing the setting revokes nothing.
 *
 * @param email - Normalized address from `ADMIN_EMAIL`
 * @returns `true` when the account was created or promoted, `false` when it already was admin
 */
export async function ensureAdmin(email: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { email }, select: { role: true } });
  if (user?.role === 'ADMIN') return false;
  await prisma.user.upsert({
    where: { email },
    update: { role: 'ADMIN' },
    create: { email, role: 'ADMIN' },
  });
  return true;
}
