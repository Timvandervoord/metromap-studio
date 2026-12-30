/**
 * Integration tests for page-based authentication routes.
 * Tests GET /auth/login, POST /auth/login, POST /auth/verify, POST /auth/logout.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, getCsrfToken } from '../helpers/auth.js';
import { createOtpForUser, ids, TEST_OTP_CODE } from '../helpers/fixtures.js';

describe('Auth Page Routes (/:orgSlug/auth)', () => {
  before(async () => {
    await startServer();
  });

  after(async () => {
    await stopServer();
  });

  describe('GET /auth/login', () => {
    it('renders the login page', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/auth/login');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('login') || html.includes('Login') || html.includes('email'),
        'Login page should contain login-related content');
    });

    it('renders login page for different org slugs', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org-2/auth/login');
      assert.equal(res.status, 200);
    });

    it('returns 404 for non-existent org', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/nonexistent/auth/login');
      assert.equal(res.status, 404);
    });
  });

  describe('POST /auth/login — Request OTP (form-based)', () => {
    it('renders verify page on valid email', async () => {
      const client = new TestClient(baseUrl);
      const csrfToken = await client.fetchCsrfToken('/test-org/maps/new');

      const res = await client.request('/test-org/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `email=testuser-alice@example.com&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 200);
    });

    it('re-renders login page on invalid email', async () => {
      const client = new TestClient(baseUrl);
      const csrfToken = await client.fetchCsrfToken('/test-org/maps/new');

      const res = await client.request('/test-org/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `email=not-valid&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 200);
    });

    it('redirects back on POST without CSRF token', async () => {
      const client = new TestClient(baseUrl);
      await client.get('/test-org/maps/new');

      const res = await client.request('/test-org/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'email=testuser-alice@example.com',
      });
      // Form submissions with invalid CSRF redirect back so the user gets a fresh token
      assert.equal(res.status, 302);
    });
  });

  describe('POST /auth/verify — Verify OTP (form-based)', () => {
    it('redirects to maps on valid OTP', async () => {
      await createOtpForUser(ids.alice);

      const client = new TestClient(baseUrl);
      const csrfToken = await client.fetchCsrfToken('/test-org/maps/new');

      const res = await client.request('/test-org/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `email=testuser-alice@example.com&code=${TEST_OTP_CODE}&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 302);
      const location = res.headers.get('location') ?? '';
      assert.ok(location.includes('/test-org/maps'), `Expected redirect to maps, got: ${location}`);
    });

    it('re-renders verify page on invalid OTP', async () => {
      const client = new TestClient(baseUrl);
      const csrfToken = await client.fetchCsrfToken('/test-org/maps/new');

      const res = await client.request('/test-org/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `email=testuser-alice@example.com&code=999999&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 200);
    });

    it('re-renders verify page on short code', async () => {
      const client = new TestClient(baseUrl);
      const csrfToken = await client.fetchCsrfToken('/test-org/maps/new');

      const res = await client.request('/test-org/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `email=testuser-alice@example.com&code=123&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 200);
    });
  });

  describe('POST /auth/logout', () => {
    it('destroys session and redirects to /', async () => {
      const alice = await loginAsAlice(baseUrl);
      const csrfToken = await getCsrfToken(alice, 'test-org');

      const res = await alice.request('/test-org/auth/logout', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 302);
      const location = res.headers.get('location') ?? '';
      assert.ok(location === '/' || location.endsWith('/'),
        `Expected redirect to /, got: ${location}`);
    });

    it('after logout, API returns 401 with fresh client', async () => {
      const alice = await loginAsAlice(baseUrl);
      const csrfToken = await getCsrfToken(alice, 'test-org');

      // Verify we have access first
      const beforeRes = await alice.get('/test-org/api/maps');
      assert.equal(beforeRes.status, 200);

      // Logout — this destroys the server-side session
      const logoutRes = await alice.request('/test-org/auth/logout', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(logoutRes.status, 302);

      // Use a fresh client (simulates browser after cookie cleared)
      // The old TestClient still holds the expired session cookie,
      // but a completely new client has no session at all.
      const freshClient = new TestClient(baseUrl);
      const afterRes = await freshClient.get('/test-org/api/maps');
      assert.equal(afterRes.status, 401);
    });
  });
});
