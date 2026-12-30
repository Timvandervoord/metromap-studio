/**
 * Integration tests for the hourly auth cleanup job.
 *
 * Requesting a login code creates a user row before anyone has proven they own
 * the mailbox. Rows that never verify and own nothing are removed after a day;
 * everything that may hold user data must survive.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prisma, seed, cleanup, disconnect, ids } from '../helpers/fixtures.js';
import { cleanupAuthData, ensureAdmin, UNVERIFIED_USER_TTL_MS } from '../../src/modules/auth/auth.service.js';

const DAY_AGO = new Date(Date.now() - UNVERIFIED_USER_TTL_MS - 60_000);

async function makeUser(email: string, data: { createdAt?: Date; lastLogin?: Date; role?: string } = {}) {
  return prisma.user.create({ data: { email, ...data } });
}

describe('cleanupAuthData', () => {
  before(async () => {
    await seed();
  });

  after(async () => {
    await cleanup();
    await disconnect();
  });

  it('removes stale unverified users and keeps everyone else', async () => {
    const stale = await makeUser('testuser-cleanup-stale@example.com', { createdAt: DAY_AGO });
    const fresh = await makeUser('testuser-cleanup-fresh@example.com');
    const verified = await makeUser('testuser-cleanup-verified@example.com', { createdAt: DAY_AGO, lastLogin: DAY_AGO });
    const admin = await makeUser('testuser-cleanup-admin@example.com', { createdAt: DAY_AGO, role: 'ADMIN' });
    const owner = await makeUser('testuser-cleanup-owner@example.com', { createdAt: DAY_AGO });
    await prisma.mapProject.create({
      data: { title: 'Kept', content: '{}', ownerId: owner.id, organizationId: ids.orgTest },
    });

    await cleanupAuthData();

    const remaining = new Set(
      (await prisma.user.findMany({
        where: { id: { in: [stale.id, fresh.id, verified.id, admin.id, owner.id] } },
        select: { id: true },
      })).map(u => u.id),
    );

    assert.equal(remaining.has(stale.id), false, 'stale unverified user must be removed');
    assert.ok(remaining.has(fresh.id), 'a user still inside the window keeps their chance to verify');
    assert.ok(remaining.has(verified.id), 'a user who ever logged in is kept');
    assert.ok(remaining.has(admin.id), 'admins are never removed');
    assert.ok(remaining.has(owner.id), 'a user who owns maps is never removed');
  });

  it('ensureAdmin creates the first admin, promotes an existing account and is repeatable', async () => {
    const role = async (email: string) => (await prisma.user.findUnique({ where: { email } }))?.role;
    assert.equal(await ensureAdmin('testuser-cleanup-first-admin@example.com'), true);
    assert.equal(await role('testuser-cleanup-first-admin@example.com'), 'ADMIN');
    assert.equal(await ensureAdmin('testuser-cleanup-first-admin@example.com'), false);

    await makeUser('testuser-cleanup-promote@example.com');
    assert.equal(await ensureAdmin('testuser-cleanup-promote@example.com'), true);
    assert.equal(await role('testuser-cleanup-promote@example.com'), 'ADMIN');
  });

  it('removes used and expired codes', async () => {
    const user = await makeUser('testuser-cleanup-otp@example.com');
    await prisma.otpCode.createMany({
      data: [
        { userId: user.id, code: 'used', used: true, expiresAt: new Date(Date.now() + 60_000) },
        { userId: user.id, code: 'expired', expiresAt: new Date(Date.now() - 60_000) },
        { userId: user.id, code: 'valid', expiresAt: new Date(Date.now() + 60_000) },
      ],
    });

    await cleanupAuthData();

    const codes = await prisma.otpCode.findMany({ where: { userId: user.id }, select: { code: true } });
    assert.deepEqual(codes.map(c => c.code), ['valid']);
  });
});
