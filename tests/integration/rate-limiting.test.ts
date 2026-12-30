/**
 * Integration tests for per-email rate limiting on OTP login and verify.
 * Validates that the rate limiter blocks requests after exceeding the threshold.
 *
 * Uses unique email addresses per test to avoid interference from other tests
 * (the in-memory rate limiter state persists for the server lifetime).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { createOtpForUser, ids, TEST_OTP_CODE, prisma } from '../helpers/fixtures.js';
import { MAX_OTP_REQUESTS_PER_IP } from '../../src/middleware/email-rate-limit.js';

describe('Per-Email Rate Limiting', () => {
  let client: TestClient;

  /** Track users created during tests for cleanup. */
  const createdUserEmails: string[] = [];

  before(async () => {
    await startServer();
    client = new TestClient(baseUrl);
  });

  after(async () => {
    for (const email of createdUserEmails) {
      const user = await prisma.user.findUnique({ where: { email } });
      if (user) {
        await prisma.otpCode.deleteMany({ where: { userId: user.id } });
        await prisma.organizationMember.deleteMany({ where: { userId: user.id } });
        await prisma.user.delete({ where: { id: user.id } });
      }
    }
    await stopServer();
  });

  /** Fetch a fresh CSRF token from the editor page (not rate-limited). */
  async function getCsrf(c: TestClient): Promise<string> {
    return c.fetchCsrfToken('/test-org/maps/new');
  }

  describe('OTP login request rate limiting', () => {
    it('allows the first 5 OTP requests for the same email', async () => {
      const email = 'testuser-ratelimit-login@example.com';
      createdUserEmails.push(email);

      for (let i = 0; i < 5; i++) {
        const c = new TestClient(baseUrl);
        const csrf = await getCsrf(c);
        const res = await c.postJson(
          '/test-org/api/auth/login',
          { email },
          { 'x-csrf-token': csrf },
        );
        assert.equal(res.status, 200, `Request ${i + 1} should succeed`);
      }
    });

    it('blocks the 6th OTP request with 429', async () => {
      // Use the same email as above — the 5 requests consumed quota
      const email = 'testuser-ratelimit-login@example.com';
      const c = new TestClient(baseUrl);
      const csrf = await getCsrf(c);

      const res = await c.postJson(
        '/test-org/api/auth/login',
        { email },
        { 'x-csrf-token': csrf },
      );
      assert.equal(res.status, 429);
      const body = await res.json() as { error: string };
      assert.ok(body.error.includes('Too many'), `Error should mention rate limiting: ${body.error}`);
    });

    it('different emails have independent rate limits', async () => {
      const email = 'testuser-ratelimit-other@example.com';
      createdUserEmails.push(email);

      const c = new TestClient(baseUrl);
      const csrf = await getCsrf(c);
      const res = await c.postJson(
        '/test-org/api/auth/login',
        { email },
        { 'x-csrf-token': csrf },
      );
      assert.equal(res.status, 200, 'Different email should not be rate-limited');
    });
  });

  describe('OTP verify rate limiting', () => {
    it('blocks after 5 verify attempts for the same email', async () => {
      const email = 'testuser-ratelimit-verify@example.com';
      createdUserEmails.push(email);

      // Ensure user exists (auto-registration from login request)
      const regClient = new TestClient(baseUrl);
      const regCsrf = await getCsrf(regClient);
      await regClient.postJson(
        '/test-org/api/auth/login',
        { email },
        { 'x-csrf-token': regCsrf },
      );

      // Send 5 invalid verify attempts (should be allowed)
      for (let i = 0; i < 5; i++) {
        const c = new TestClient(baseUrl);
        const csrf = await getCsrf(c);
        const res = await c.postJson(
          '/test-org/api/auth/verify',
          { email, code: '999999' },
          { 'x-csrf-token': csrf },
        );
        // Should be 401 (invalid code), not 429 (rate limited)
        assert.equal(res.status, 401, `Verify attempt ${i + 1} should return 401 (invalid code)`);
      }

      // 6th attempt should be rate-limited (429)
      const c = new TestClient(baseUrl);
      const csrf = await getCsrf(c);
      const res = await c.postJson(
        '/test-org/api/auth/verify',
        { email, code: '999999' },
        { 'x-csrf-token': csrf },
      );
      assert.equal(res.status, 429);
      const body = await res.json() as { error: string };
      assert.ok(body.error.includes('Too many'), `Error should mention rate limiting: ${body.error}`);
    });
  });

  describe('Rate limit response format', () => {
    it('429 response includes retryAfterSeconds in error message', async () => {
      // This email was already rate-limited in the login test above
      const email = 'testuser-ratelimit-login@example.com';
      const c = new TestClient(baseUrl);
      const csrf = await getCsrf(c);

      const res = await c.postJson(
        '/test-org/api/auth/login',
        { email },
        { 'x-csrf-token': csrf },
      );
      assert.equal(res.status, 429);
      const body = await res.json() as { error: string };
      // Should mention seconds
      assert.ok(body.error.match(/\d+ seconds/), `Error should include retry time: ${body.error}`);
    });
  });

  // LAST: uses up the per-IP code-request budget of the test client's address.
  // Without it, an anonymous script can mail login codes to any number of
  // addresses: successful requests never counted towards the IP limiter.
  describe('OTP requests per IP', () => {
    it('caps code requests from one IP across different addresses', async () => {
      const c = new TestClient(baseUrl);
      const csrf = await getCsrf(c);
      let blocked: Response | null = null;
      let blockedEmail = '';

      for (let i = 0; i <= MAX_OTP_REQUESTS_PER_IP && !blocked; i++) {
        const email = `testuser-ipcap-${i}@example.com`;
        createdUserEmails.push(email);
        const res = await c.postJson('/test-org/api/auth/login', { email }, { 'x-csrf-token': csrf });
        if (res.status === 429) {
          blocked = res;
          blockedEmail = email;
        } else {
          assert.equal(res.status, 200, `Request ${i + 1} should succeed`);
        }
      }

      assert.ok(blocked, `a 429 should come within ${MAX_OTP_REQUESTS_PER_IP + 1} requests`);
      const body = await blocked.json() as { error: string };
      assert.match(body.error, /\d+ seconds/, `Error should include retry time: ${body.error}`);
      assert.equal(
        await prisma.user.findUnique({ where: { email: blockedEmail } }),
        null,
        'a blocked request must not create a user',
      );
    });
  });
});
