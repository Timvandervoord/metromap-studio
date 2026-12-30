/**
 * @fileoverview Deterministic seed data for integration tests.
 *
 * Creates a reproducible test world with:
 * - 3 organizations: `public` (default), `test-org`, `test-org-2`
 * - 3 users: Alice (USER), Bob (USER), Admin (ADMIN)
 * - Org memberships: Alice→test-org, Bob→test-org-2, Admin→test-org + public
 * - 4 maps: Alice has 3 (one shared), Bob has 1
 *
 * All test users use the `testuser-` email prefix for easy identification
 * and safe cleanup. The `cleanup()` function deletes only records matching
 * this prefix, preserving any pre-existing data.
 *
 * @module tests/helpers/fixtures
 * @requires {@link @prisma/client} - Database access
 */
import crypto from 'node:crypto';
import { prisma } from '../../src/config/db.js';

/**
 * Hash an OTP code with HMAC-SHA-256, matching the algorithm in `auth.service.ts`.
 *
 * @param code - Plaintext OTP code (e.g. `"123456"`).
 * @returns Hex-encoded HMAC-SHA-256 hash.
 */
function hashOtp(code: string): string {
  const secret = process.env.SESSION_SECRET ?? '';
  return crypto.createHmac('sha256', secret).update(code).digest('hex');
}

/**
 * Known plaintext OTP code used by {@link createOtpForUser}.
 * Tests pass this code to `POST /api/auth/verify` to complete login.
 */
export const TEST_OTP_CODE = '123456';

/**
 * UUIDs of all seeded records, populated by {@link seed} at test startup.
 *
 * Used by test files to reference specific records without database lookups:
 * `ids.alice`, `ids.aliceMap1`, `ids.orgTest`, etc.
 */
export const ids = {
  orgPublic: '',
  orgTest: '',
  orgTest2: '',
  alice: '',
  bob: '',
  admin: '',
  aliceMap1: '',
  aliceMap2: '',
  aliceSharedMap: '',
  bobMap1: '',
};

/**
 * Seed the test database with deterministic fixture data.
 *
 * Cleans up any leftover data from previous runs first (via {@link cleanup})
 * to ensure idempotency. Uses `upsert` for organizations and users,
 * `create` for maps (which get unique auto-generated IDs).
 *
 * Populates the {@link ids} object with all created record UUIDs.
 */
export async function seed(): Promise<void> {
  // Clean up any leftover data from previous runs
  await cleanup();

  // --- Organizations ---
  const orgPublic = await prisma.organization.upsert({
    where: { slug: 'public' },
    update: {},
    create: { slug: 'public', name: 'Public', isDefault: true },
  });

  const orgTest = await prisma.organization.upsert({
    where: { slug: 'test-org' },
    update: {},
    create: { slug: 'test-org', name: 'Test Organization' },
  });

  const orgTest2 = await prisma.organization.upsert({
    where: { slug: 'test-org-2' },
    update: {},
    create: { slug: 'test-org-2', name: 'Test Organization 2' },
  });

  ids.orgPublic = orgPublic.id;
  ids.orgTest = orgTest.id;
  ids.orgTest2 = orgTest2.id;

  // --- Users ---
  const alice = await prisma.user.upsert({
    where: { email: 'testuser-alice@example.com' },
    update: {},
    create: { email: 'testuser-alice@example.com', role: 'USER' },
  });

  const bob = await prisma.user.upsert({
    where: { email: 'testuser-bob@example.com' },
    update: {},
    create: { email: 'testuser-bob@example.com', role: 'USER' },
  });

  const admin = await prisma.user.upsert({
    where: { email: 'testuser-admin@example.com' },
    update: {},
    create: { email: 'testuser-admin@example.com', role: 'ADMIN' },
  });

  ids.alice = alice.id;
  ids.bob = bob.id;
  ids.admin = admin.id;

  // --- Memberships ---
  await prisma.organizationMember.upsert({
    where: { userId_organizationId: { userId: alice.id, organizationId: orgTest.id } },
    update: {},
    create: { userId: alice.id, organizationId: orgTest.id },
  });

  await prisma.organizationMember.upsert({
    where: { userId_organizationId: { userId: bob.id, organizationId: orgTest2.id } },
    update: {},
    create: { userId: bob.id, organizationId: orgTest2.id },
  });

  await prisma.organizationMember.upsert({
    where: { userId_organizationId: { userId: admin.id, organizationId: orgTest.id } },
    update: {},
    create: { userId: admin.id, organizationId: orgTest.id },
  });

  // Admin also a member of public org (for global admin access)
  await prisma.organizationMember.upsert({
    where: { userId_organizationId: { userId: admin.id, organizationId: orgPublic.id } },
    update: {},
    create: { userId: admin.id, organizationId: orgPublic.id },
  });

  // --- Maps ---
  const aliceMap1 = await prisma.mapProject.create({
    data: {
      title: 'Alice Map 1',
      description: 'First test map',
      content: '{"lines":[],"stations":[]}',
      ownerId: alice.id,
      organizationId: orgTest.id,
    },
  });

  const aliceMap2 = await prisma.mapProject.create({
    data: {
      title: 'Alice Map 2',
      description: 'Second test map',
      content: '{"lines":[1],"stations":[2]}',
      ownerId: alice.id,
      organizationId: orgTest.id,
    },
  });

  const aliceSharedMap = await prisma.mapProject.create({
    data: {
      title: 'Alice Shared Map',
      description: 'A shared map',
      content: '{"lines":[],"stations":[],"shared":true}',
      ownerId: alice.id,
      organizationId: orgTest.id,
      isPublic: true,
      shareCode: 'abc123def456abc123def456abc12345',
    },
  });

  const bobMap1 = await prisma.mapProject.create({
    data: {
      title: 'Bob Map 1',
      description: 'Bob first map',
      content: '{"lines":[],"stations":[]}',
      ownerId: bob.id,
      organizationId: orgTest2.id,
    },
  });

  ids.aliceMap1 = aliceMap1.id;
  ids.aliceMap2 = aliceMap2.id;
  ids.aliceSharedMap = aliceSharedMap.id;
  ids.bobMap1 = bobMap1.id;
}

/**
 * Insert a valid, pre-hashed OTP code into the database for a given user.
 *
 * Invalidates any existing unused codes first (matching `auth.service.ts` behavior),
 * then creates a new code using {@link TEST_OTP_CODE} with a 10-minute expiry.
 *
 * @param userId - The user's UUID (must exist in the database).
 * @returns The created `OtpCode` record.
 */
export async function createOtpForUser(userId: string) {
  // Invalidate existing codes first
  await prisma.otpCode.updateMany({
    where: { userId, used: false },
    data: { used: true },
  });

  return prisma.otpCode.create({
    data: {
      code: hashOtp(TEST_OTP_CODE),
      userId,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 min from now
    },
  });
}

/**
 * Delete all test data from the database in reverse dependency order.
 *
 * Only deletes records associated with `testuser-*` emails and test org slugs,
 * preserving any pre-existing data. The `public` org is only deleted if it has
 * no remaining members (to handle the case where it was created by this fixture).
 */
export async function cleanup(): Promise<void> {
  // Delete in reverse dependency order
  await prisma.otpCode.deleteMany({
    where: { user: { email: { startsWith: 'testuser-' } } },
  });
  await prisma.mapProject.deleteMany({
    where: { owner: { email: { startsWith: 'testuser-' } } },
  });
  await prisma.organizationMember.deleteMany({
    where: { user: { email: { startsWith: 'testuser-' } } },
  });
  await prisma.user.deleteMany({
    where: { email: { startsWith: 'testuser-' } },
  });
  await prisma.organization.deleteMany({
    where: { slug: { in: ['test-org', 'test-org-2'] } },
  });
  // Keep 'public' org if it existed before, or clean it too
  await prisma.organization.deleteMany({
    where: { slug: 'public', members: { none: {} } },
  });
}

/**
 * Disconnect the Prisma client. Call during test teardown to release the SQLite connection.
 */
export async function disconnect(): Promise<void> {
  await prisma.$disconnect();
}

export { prisma };
