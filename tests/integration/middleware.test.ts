/**
 * Integration tests for middleware: flash messages, organization resolution,
 * compression, and cache-control headers.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAdmin, loginAsAlice, getCsrfToken } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Middleware Integration', () => {
  let admin: TestClient;
  let adminCsrf: string;

  /** Track orgs created during tests for cleanup. */
  const createdOrgIds: string[] = [];

  before(async () => {
    await startServer();
    admin = await loginAsAdmin(baseUrl);
    adminCsrf = await getCsrfToken(admin, 'test-org');
  });

  after(async () => {
    for (const id of createdOrgIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => {});
    }
    await stopServer();
  });

  // ── Flash messages (PRG flow) ────────────────────────────────────

  describe('Flash messages (PRG flow)', () => {
    it('flash message survives redirect after org creation', async () => {
      const csrfToken = await admin.fetchCsrfToken('/admin/organizations/new');

      // POST to create org — expect 302 redirect
      const postRes = await admin.request('/admin/organizations', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `slug=test-flash-org&name=Flash+Test+Org&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(postRes.status, 302, 'Should redirect after create');

      // Follow the redirect — flash message should appear on the target page
      const location = postRes.headers.get('location')!;
      const getRes = await admin.get(location);
      assert.equal(getRes.status, 200);
      const html = await getRes.text();
      assert.ok(
        html.includes('alert-success') && html.includes('Flash Test Org'),
        'Redirect target should contain the flash success message with org name',
      );

      // Clean up
      const org = await prisma.organization.findUnique({ where: { slug: 'test-flash-org' } });
      if (org) createdOrgIds.push(org.id);
    });

    it('flash message is cleared after being read', async () => {
      // Visit the same page again — the flash should be gone
      const secondRes = await admin.get('/admin/organizations');
      assert.equal(secondRes.status, 200);
      const html = await secondRes.text();

      // Count occurrences of alert-success — should be 0 (flash was consumed)
      const matches = html.match(/alert-success/g);
      const count = matches ? matches.length : 0;
      assert.ok(count === 0, `Expected no alert-success on second visit, found ${count}`);
    });
  });

  // ── Organization resolution ──────────────────────────────────────

  describe('Organization resolution', () => {
    it('returns 404 for slug with special characters', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/test%20org/maps/new');
      assert.equal(res.status, 404);
    });

    it('slug lookup is case-sensitive (uppercase returns 404)', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/Test-Org/maps/new');
      assert.equal(res.status, 404);
    });

    it('org resolution works for valid slug', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/test-org/maps/new');
      assert.equal(res.status, 200);
    });
  });

  // ── Compression ──────────────────────────────────────────────────

  describe('Compression', () => {
    it('serves compressed responses when Accept-Encoding is set', async () => {
      // Use raw fetch (not TestClient) to control headers precisely
      const res = await fetch(`${baseUrl}/test-org/maps/new`, {
        headers: { 'accept-encoding': 'gzip, deflate, br' },
      });
      assert.equal(res.status, 200);

      const encoding = res.headers.get('content-encoding');
      assert.ok(
        encoding && ['gzip', 'deflate', 'br'].includes(encoding),
        `Expected compressed content-encoding, got "${encoding}"`,
      );
    });
  });

  // ── Cache-Control headers ────────────────────────────────────────

  describe('Cache-Control headers', () => {
    it('dynamic pages have no-store cache-control', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/test-org/maps/new');
      assert.equal(res.status, 200);
      const cacheControl = res.headers.get('cache-control');
      assert.ok(
        cacheControl?.includes('no-store'),
        `Expected cache-control to include "no-store", got "${cacheControl}"`,
      );
    });

    it('health endpoint has no-store cache-control', async () => {
      const res = await fetch(`${baseUrl}/health`);
      assert.equal(res.status, 200);
      const cacheControl = res.headers.get('cache-control');
      assert.ok(
        cacheControl?.includes('no-store'),
        `Expected cache-control to include "no-store", got "${cacheControl}"`,
      );
    });
  });

  // ── Low priority todos ───────────────────────────────────────────

  describe('Low priority', () => {
    it.todo('Turnstile CAPTCHA with valid token');
    it.todo('Turnstile skip when key not set');
    it.todo('Trust proxy X-Forwarded-For handling');
  });

  // ── Absolute session expiry ──────────────────────────────────────

  describe('Absolute session expiry', () => {
    it('regenerates an expired session cleanly: response completes and user is logged out', async () => {
      const alice = await loginAsAlice(baseUrl);

      // Sanity: authenticated API access works
      const beforeRes = await alice.request('/test-org/api/maps');
      assert.equal(beforeRes.status, 200, 'Alice should be authenticated before expiry');

      // Tamper the persisted session: set createdAt beyond the 30-day absolute cap.
      // Cookie value is "s%3A<sid>.<signature>" — extract the raw sid.
      const rawCookie = alice.getCookie('connect.sid');
      assert.ok(rawCookie, 'Session cookie should exist');
      const decoded = decodeURIComponent(rawCookie);
      const sid = decoded.slice(2, decoded.indexOf('.', 2));

      const db = new DatabaseSync(path.join(process.env['SESSION_DB_DIR'] || process.cwd(), 'sessions.db'));
      try {
        const row = db
          .prepare('SELECT sess FROM sessions WHERE sid = ?')
          .get(sid) as { sess: string } | undefined;
        assert.ok(row, 'Session row should exist in sessions.db');
        const sess = JSON.parse(row.sess) as Record<string, unknown>;
        sess.createdAt = Date.now() - 31 * 24 * 60 * 60 * 1000; // 31 days ago
        db.prepare('UPDATE sessions SET sess = ? WHERE sid = ?')
          .run(JSON.stringify(sess), sid);
      } finally {
        db.close();
      }

      // The next request crosses the absolute cap. It must COMPLETE (no hang,
      // no 500 from a broken session object) and be anonymous again (401).
      const afterRes = await alice.request('/test-org/api/maps', {
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(afterRes.status, 401, 'Expired session should be logged out, not 500/hang');

      // The regenerated (fresh anonymous) session must be fully functional
      const followUp = await alice.request('/test-org/maps/new', {
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(followUp.status, 200, 'Follow-up request should render normally');
    });
  });
});
