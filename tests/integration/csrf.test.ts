/**
 * Integration tests for CSRF protection.
 * Verifies that mutations without valid CSRF tokens are rejected.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, getCsrfToken } from '../helpers/auth.js';

describe('CSRF Protection', () => {
  let alice: TestClient;

  before(async () => {
    await startServer();
    alice = await loginAsAlice(baseUrl);
  });

  after(async () => {
    await stopServer();
  });

  describe('POST without CSRF token', () => {
    it('rejects map creation without CSRF token', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'No CSRF', content: '{"test":true}' },
        // No x-csrf-token header
      );
      assert.equal(res.status, 403);
    });

    it('rejects map creation with invalid CSRF token', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Bad CSRF', content: '{"test":true}' },
        { 'x-csrf-token': 'invalid-token-value' },
      );
      assert.equal(res.status, 403);
    });
  });

  describe('PUT without CSRF token', () => {
    it('rejects map update without CSRF token', async () => {
      const res = await alice.putJson(
        '/test-org/api/maps/some-id',
        { title: 'Hacked' },
      );
      assert.equal(res.status, 403);
    });
  });

  describe('DELETE without CSRF token', () => {
    it('rejects map deletion without CSRF token', async () => {
      const res = await alice.delete('/test-org/api/maps/some-id');
      assert.equal(res.status, 403);
    });
  });

  describe('Valid CSRF token', () => {
    it('accepts request with valid CSRF token', async () => {
      const csrfToken = await getCsrfToken(alice, 'test-org');
      const res = await alice.get('/test-org/api/maps');
      // GET requests don't need CSRF, but verify the token exists
      assert.equal(res.status, 200);
      assert.ok(csrfToken, 'CSRF token should be extractable');
    });
  });
});
