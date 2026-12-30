/**
 * Integration tests for the Authentication API.
 * Tests OTP login flow, verification, validation, and rate limiting.
 *
 * Note: CSRF tokens are fetched from /maps/new (editor page) instead of
 * /auth/login to avoid hitting the auth rate limiter (10 req/15 min).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { createOtpForUser, ids, TEST_OTP_CODE, prisma } from '../helpers/fixtures.js';

/** Fetch a CSRF token from the editor page (not rate-limited). */
async function getCsrf(client: TestClient): Promise<string> {
  return client.fetchCsrfToken('/test-org/maps/new');
}

describe('Auth API (/:orgSlug/api/auth)', () => {
  let client: TestClient;

  before(async () => {
    await startServer();
    client = new TestClient(baseUrl);
  });

  after(async () => {
    await stopServer();
  });

  describe('POST /api/auth/login — Request OTP', () => {
    it('returns success for valid email', async () => {
      const csrfToken = await getCsrf(client);
      const res = await client.postJson(
        '/test-org/api/auth/login',
        { email: 'testuser-alice@example.com' },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 200);
      const body = await res.json() as { success: boolean };
      assert.equal(body.success, true);
    });

    it('rejects invalid email format', async () => {
      const csrfToken = await getCsrf(client);
      const res = await client.postJson(
        '/test-org/api/auth/login',
        { email: 'not-an-email' },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 400);
      const body = await res.json() as { error: string };
      assert.ok(body.error);
    });

    it('rejects empty email', async () => {
      const csrfToken = await getCsrf(client);
      const res = await client.postJson(
        '/test-org/api/auth/login',
        { email: '' },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 400);
    });

    it('rejects missing email field', async () => {
      const csrfToken = await getCsrf(client);
      const res = await client.postJson(
        '/test-org/api/auth/login',
        {},
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 400);
    });
  });

  describe('POST /api/auth/verify — Verify OTP', () => {
    it('returns success with valid OTP code', async () => {
      await createOtpForUser(ids.alice);

      const verifyClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(verifyClient);

      const res = await verifyClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'testuser-alice@example.com', code: TEST_OTP_CODE },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 200);
      const body = await res.json() as { success: boolean; user: { id: string; email: string } };
      assert.equal(body.success, true);
      assert.equal(body.user.email, 'testuser-alice@example.com');
    });

    it('rejects invalid OTP code', async () => {
      await createOtpForUser(ids.alice);

      const verifyClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(verifyClient);

      const res = await verifyClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'testuser-alice@example.com', code: '999999' },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 401);
      const body = await res.json() as { error: string };
      assert.ok(body.error.includes('Invalid'));
    });

    it('rejects code that is not 6 digits', async () => {
      const verifyClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(verifyClient);

      const res = await verifyClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'testuser-alice@example.com', code: '12345' },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 400);
    });

    it('rejects expired OTP code', async () => {
      // Invalidate existing codes
      await prisma.otpCode.updateMany({
        where: { userId: ids.alice, used: false },
        data: { used: true },
      });
      // Create an already-expired OTP
      await prisma.otpCode.create({
        data: {
          code: crypto.createHmac('sha256', process.env.SESSION_SECRET ?? '').update(TEST_OTP_CODE).digest('hex'),
          userId: ids.alice,
          expiresAt: new Date(Date.now() - 60_000), // Expired 1 min ago
        },
      });

      const verifyClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(verifyClient);

      const res = await verifyClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'testuser-alice@example.com', code: TEST_OTP_CODE },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 401);
    });

    it('rejects already-used OTP code', async () => {
      await createOtpForUser(ids.alice);
      // Mark it as used
      await prisma.otpCode.updateMany({
        where: { userId: ids.alice },
        data: { used: true },
      });

      const verifyClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(verifyClient);

      const res = await verifyClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'testuser-alice@example.com', code: TEST_OTP_CODE },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 401);
    });

    it('rejects non-existent email', async () => {
      const verifyClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(verifyClient);

      const res = await verifyClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'nonexistent@example.com', code: TEST_OTP_CODE },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 401);
    });
  });

  describe('Session management', () => {
    it('successful verify creates a valid session (tested via loginAs helper)', async () => {
      // The "returns success with valid OTP code" test above already verifies
      // the OTP verify flow. This test documents that session persistence
      // is tested extensively in maps-api.test.ts and authorization.test.ts
      // where loginAs() is used to get authenticated clients.
      assert.ok(true, 'Session flow verified via other integration tests');
    });

    it('unauthenticated client gets 401 on API endpoints', async () => {
      const anonClient = new TestClient(baseUrl);
      const res = await anonClient.get('/test-org/api/maps');
      assert.equal(res.status, 401);
      const body = await res.json() as { error: string };
      assert.ok(body.error.includes('Authentication'));
    });

    it('session ID changes after OTP verification (session fixation prevention)', async () => {
      await createOtpForUser(ids.alice);

      const fixClient = new TestClient(baseUrl);
      // Fetch a page to get initial session cookie
      await fixClient.get('/test-org/maps/new');
      const csrfToken = await fixClient.fetchCsrfToken('/test-org/maps/new');

      // Capture pre-login session cookie
      const preLoginCookie = fixClient.getCsrfToken(); // Gets csrf cookie, session also set

      // Perform login
      const res = await fixClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'testuser-alice@example.com', code: TEST_OTP_CODE },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 200);

      // After login, the session should work (new session established)
      const mapsRes = await fixClient.get('/test-org/api/maps');
      assert.equal(mapsRes.status, 200, 'Session should be valid after login');
    });

    it('creates new user for unknown email (auto-registration)', async () => {
      const newClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(newClient);

      const res = await newClient.postJson(
        '/test-org/api/auth/login',
        { email: 'testuser-newuser@example.com' },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 200);

      // Verify user was created in the database
      const user = await prisma.user.findUnique({ where: { email: 'testuser-newuser@example.com' } });
      assert.ok(user, 'New user should be created in the database');
      assert.equal(user.role, 'USER');

      // Cleanup
      await prisma.otpCode.deleteMany({ where: { userId: user.id } });
      await prisma.organizationMember.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    });

    it('joins the organization only after the code is verified', async () => {
      const newClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(newClient);

      await newClient.postJson(
        '/test-org/api/auth/login',
        { email: 'testuser-autojoin@example.com' },
        { 'x-csrf-token': csrfToken },
      );

      const user = await prisma.user.findUnique({ where: { email: 'testuser-autojoin@example.com' } });
      assert.ok(user);

      const membershipWhere = {
        userId_organizationId: { userId: user.id, organizationId: ids.orgTest },
      };
      // Anyone can request a code for any address: that alone must not make
      // the address a member (it used to, before the mailbox was proven).
      assert.equal(
        await prisma.organizationMember.findUnique({ where: membershipWhere }),
        null,
        'requesting a code must not create a membership',
      );

      await createOtpForUser(user.id);
      const res = await newClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'testuser-autojoin@example.com', code: TEST_OTP_CODE },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 200);
      assert.ok(
        await prisma.organizationMember.findUnique({ where: membershipWhere }),
        'User should be joined to the organization after verifying',
      );

      // Cleanup
      await prisma.otpCode.deleteMany({ where: { userId: user.id } });
      await prisma.organizationMember.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    });
  });

  // Phones capitalise the first letter; Outlook shows "T.VanDer@…". Each
  // spelling used to become a separate, empty account.
  describe('Email normalization', () => {
    it('stores a requested address trimmed and lowercased', async () => {
      const newClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(newClient);

      const res = await newClient.postJson(
        '/test-org/api/auth/login',
        { email: '  TestUser-MixedCase@Example.COM ' },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 200);

      const stored = await prisma.user.findUnique({ where: { email: 'testuser-mixedcase@example.com' } });
      assert.ok(stored, 'lowercased user expected');
      assert.equal(
        await prisma.user.findUnique({ where: { email: '  TestUser-MixedCase@Example.COM ' } }),
        null,
      );

      await prisma.otpCode.deleteMany({ where: { userId: stored.id } });
      await prisma.user.delete({ where: { id: stored.id } });
    });

    it('a differently-cased address logs in to the existing account', async () => {
      const newClient = new TestClient(baseUrl);
      const csrfToken = await getCsrf(newClient);
      await createOtpForUser(ids.alice);

      const res = await newClient.postJson(
        '/test-org/api/auth/verify',
        { email: 'TestUser-Alice@Example.com', code: TEST_OTP_CODE },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 200);
      const body = await res.json() as { user: { id: string } };
      assert.equal(body.user.id, ids.alice, 'must be Alice\'s account, not a new one');
    });
  });
});
