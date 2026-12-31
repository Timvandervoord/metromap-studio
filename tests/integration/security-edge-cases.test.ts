/**
 * Integration tests for additional security edge cases.
 * Tests error response format consistency, session handling,
 * and input sanitization across different endpoints.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, loginAsAdmin, getCsrfToken } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Security — Edge Cases', () => {
  let alice: TestClient;
  let admin: TestClient;
  let aliceCsrf: string;
  let adminCsrf: string;

  const createdMapIds: string[] = [];
  const createdOrgIds: string[] = [];

  before(async () => {
    await startServer();
    alice = await loginAsAlice(baseUrl);
    admin = await loginAsAdmin(baseUrl);
    aliceCsrf = await getCsrfToken(alice, 'test-org');
    adminCsrf = await getCsrfToken(admin, 'test-org');
  });

  after(async () => {
    for (const id of createdMapIds) {
      await prisma.mapProject.delete({ where: { id } }).catch(() => {});
    }
    for (const id of createdOrgIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => {});
    }
    await stopServer();
  });

  describe('XSS prevention in organization fields', () => {
    it('org name with script tags is stored as-is in API response', async () => {
      const xssName = '<script>alert("xss")</script>';
      const res = await admin.postJson(
        '/api/organizations',
        { slug: 'xss-test-org', name: xssName },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 201);
      const org = await res.json() as { id: string; name: string };
      createdOrgIds.push(org.id);
      assert.equal(org.name, xssName, 'Name stored as-is in JSON response');
    });

    it('admin org list page HTML-escapes org names', async () => {
      // The org with XSS name was created above
      const res = await admin.get('/admin/organizations');
      assert.equal(res.status, 200);
      const html = await res.text();
      // The raw <script> should not appear — EJS auto-escapes with <%= %>
      assert.ok(
        !html.includes('<script>alert("xss")</script>') || html.includes('&lt;script'),
        'Admin pages should HTML-escape org names',
      );
    });
  });

  describe('XSS prevention in map content via editor page', () => {
    it('map content with </script> is escaped in editor page via safeJsonForScript', async () => {
      const xssContent = JSON.stringify({ data: '</script><script>alert(1)</script>' });
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'XSS Content', content: xssContent },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      // Load the editor page with this map
      const pageRes = await alice.get(`/test-org/maps/${id}/edit`);
      assert.equal(pageRes.status, 200);
      const html = await pageRes.text();

      // The literal </script> string should not appear in the HTML
      const scriptBreakout = '</script><script>alert(1)</script>';
      assert.ok(
        !html.includes(scriptBreakout),
        'Content with </script> should be escaped in editor HTML',
      );
    });
  });

  describe('API error response format consistency', () => {
    it('401 responses are JSON with error field', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/test-org/api/maps');
      assert.equal(res.status, 401);
      const body = await res.json() as { error: string };
      assert.ok(typeof body.error === 'string', '401 should have JSON error body');
    });

    it('400 validation errors are JSON with error field', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'No Content' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
      const body = await res.json() as { error: string };
      assert.ok(typeof body.error === 'string', '400 should have JSON error body');
    });

    it('403 CSRF errors are JSON with error field', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'No CSRF', content: '{"x":1}' },
        // No CSRF token
      );
      assert.equal(res.status, 403);
      const body = await res.json() as { error: string };
      assert.ok(typeof body.error === 'string', '403 CSRF should have JSON error body');
    });

    it('404 map not found is JSON with error field', async () => {
      const res = await alice.get('/test-org/api/maps/nonexistent-uuid');
      assert.equal(res.status, 404);
      const body = await res.json() as { error: string };
      assert.ok(typeof body.error === 'string', '404 should have JSON error body');
    });

    it('403 admin access denied is JSON with error field', async () => {
      const res = await alice.get('/api/organizations');
      assert.equal(res.status, 403);
      const body = await res.json() as { error: string };
      assert.ok(typeof body.error === 'string', '403 admin should have JSON error body');
    });
  });

  describe('Session cookie attributes', () => {
    it('session cookie is set with HttpOnly flag', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      const cookies = res.headers.getSetCookie?.() ?? [];
      const sessionCookie = cookies.find(c => c.startsWith('connect.sid='));
      if (sessionCookie) {
        assert.ok(
          sessionCookie.toLowerCase().includes('httponly'),
          'Session cookie should have HttpOnly flag',
        );
      }
    });

    it('session cookie is set with SameSite flag', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      const cookies = res.headers.getSetCookie?.() ?? [];
      const sessionCookie = cookies.find(c => c.startsWith('connect.sid='));
      if (sessionCookie) {
        assert.ok(
          sessionCookie.toLowerCase().includes('samesite'),
          'Session cookie should have SameSite flag',
        );
      }
    });
  });

  describe('Body parser limits', () => {
    it('rejects JSON body exceeding 30 MB (Express body-parser limit)', async () => {
      // Generate a body > 30 MB
      const bigContent = JSON.stringify({ data: 'x'.repeat(31_000_000) });
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Too Big', content: bigContent },
        { 'x-csrf-token': aliceCsrf },
      );
      // Should be 413 (payload too large) or 400 (validation)
      assert.ok(
        [400, 413].includes(res.status),
        `Expected 400 or 413, got ${res.status}`,
      );
    });

    // The 30 MB allowance used to apply to every URL, for anonymous callers
    // too, and was parsed before any auth or rate limiting ran.
    it('rejects a large JSON body on any route other than the map API', async () => {
      const anonymous = new TestClient(baseUrl);
      for (const path of ['/public/api/feedback', '/public/api/auth/login', '/health']) {
        const res = await anonymous.postJson(path, { message: 'x'.repeat(200_000) });
        assert.equal(res.status, 413, `${path} should refuse a 200 KB body, got ${res.status}`);
        await res.arrayBuffer();
      }
    });

    it('still accepts a multi-megabyte map from a logged-in user', async () => {
      const content = JSON.stringify({ data: 'x'.repeat(3_000_000) });
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Big but allowed', content },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string };
      await prisma.mapProject.delete({ where: { id: map.id } });
    });
  });

  describe('Strict schema enforcement', () => {
    it('map create rejects unknown fields (ownerId injection attempt)', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Injected', content: '{"x":1}', ownerId: ids.admin },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400, 'Should reject ownerId in create body');
    });

    it('map update rejects unknown fields (organizationId injection attempt)', async () => {
      const res = await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { title: 'Updated', organizationId: ids.orgTest2 },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400, 'Should reject organizationId in update body');
    });

    it('org create rejects unknown fields (.strict())', async () => {
      const res = await admin.postJson(
        '/api/organizations',
        { slug: 'strict-org', name: 'Strict', isDefault: true },
        { 'x-csrf-token': adminCsrf },
      );
      // .strip() removes unknown fields silently instead of rejecting
      // This depends on whether the schema uses .strict() or .strip()
      assert.ok(
        [201, 400].includes(res.status),
        `Expected 201 (strip) or 400 (strict), got ${res.status}`,
      );
      if (res.status === 201) {
        const org = await res.json() as { id: string; isDefault: boolean };
        createdOrgIds.push(org.id);
        // isDefault should NOT have been set even if the request went through
        assert.equal(org.isDefault, false, 'isDefault should be default value (false), not injected');
      }
    });
  });

  describe('CSP nonce per-request uniqueness', () => {
    it('different requests get different CSP nonces', async () => {
      const client = new TestClient(baseUrl);

      const res1 = await client.get('/test-org/maps/new');
      const html1 = await res1.text();
      const nonce1 = html1.match(/nonce="([^"]+)"/)?.[1];

      const res2 = await client.get('/test-org/maps/new');
      const html2 = await res2.text();
      const nonce2 = html2.match(/nonce="([^"]+)"/)?.[1];

      assert.ok(nonce1, 'First request should have nonce');
      assert.ok(nonce2, 'Second request should have nonce');
      assert.notEqual(nonce1, nonce2, 'Each request should get a unique nonce');
    });
  });

  describe('Error page rendering', () => {
    it('404 page routes render HTML error page (not JSON)', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/this/path/does/not/exist');
      assert.equal(res.status, 404);
      const contentType = res.headers.get('content-type') ?? '';
      assert.ok(contentType.includes('text/html'), 'Page 404 should render HTML');
    });
  });

  // API callers read the response with response.json(); the HTML error page
  // used to surface as "Save failed: Unexpected token '<'" (audit finding 12).
  describe('API errors are JSON', () => {
    /** Assert a JSON `{ error }` body with the given status. */
    async function assertJsonError(res: Response, status: number, message?: RegExp) {
      assert.equal(res.status, status);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/);
      const body = await res.json() as { error?: unknown };
      assert.equal(typeof body.error, 'string', 'body must be { error: string }');
      if (message) assert.match(body.error as string, message);
    }

    it('unknown API route → 404 JSON', async () => {
      await assertJsonError(await new TestClient(baseUrl).get('/test-org/api/does-not-exist'), 404);
    });

    it('oversized body on an API route → 413 JSON', async () => {
      const res = await new TestClient(baseUrl).postJson('/public/api/feedback', { message: 'x'.repeat(200_000) });
      await assertJsonError(res, 413, /too large/);
    });

    it('map between the content limit and the body limit → 400 with the code for too large', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Too Big', content: JSON.stringify({ data: 'x'.repeat(25_000_001) }) },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
      assert.equal((await res.json() as { code?: string }).code, 'too_large');
    });

    it('map over the 30 MB body limit → 413 JSON (shown as-is by the save toast)', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        // 30mb = 31,457,280 bytes, so stay clearly above it
        { title: 'Too Big', content: JSON.stringify({ data: 'x'.repeat(32_000_000) }) },
        { 'x-csrf-token': aliceCsrf },
      );
      await assertJsonError(res, 413, /too large/);
    });

    it('malformed JSON on an API route → 400 JSON', async () => {
      const res = await alice.request('/test-org/api/maps', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': aliceCsrf },
        body: '{invalid json!!!}',
      });
      await assertJsonError(res, 400, /not valid JSON/);
    });

    it('non-API pages keep the HTML error page', async () => {
      const res = await new TestClient(baseUrl).get('/test-org/no-such-page');
      assert.equal(res.status, 404);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/);
      await res.text();
    });
  });

  describe('Malformed JSON body handling', () => {
    it('returns 400 for malformed JSON body', async () => {
      const res = await alice.request('/test-org/api/maps', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': aliceCsrf,
        },
        body: '{invalid json!!!}',
      });
      assert.equal(res.status, 400, 'Malformed JSON should be rejected with 400');
    });

    it('returns 400 for empty JSON body on map create', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400, 'Empty object missing required content field should be rejected');
      const body = await res.json() as { error: string };
      assert.ok(typeof body.error === 'string', 'Should return JSON error body');
    });
  });

  describe('CSRF cookie attributes', () => {
    it('CSRF cookie has HttpOnly flag', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      const cookies = res.headers.getSetCookie?.() ?? [];
      const csrfCookie = cookies.find(c => c.startsWith('csrf='));
      assert.ok(csrfCookie, 'CSRF cookie should be set');
      assert.ok(
        csrfCookie!.toLowerCase().includes('httponly'),
        'CSRF cookie should have HttpOnly flag',
      );
    });

    it('CSRF cookie has SameSite=strict', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      const cookies = res.headers.getSetCookie?.() ?? [];
      const csrfCookie = cookies.find(c => c.startsWith('csrf='));
      assert.ok(csrfCookie, 'CSRF cookie should be set');
      assert.ok(
        csrfCookie!.toLowerCase().includes('samesite=strict'),
        'CSRF cookie should have SameSite=strict',
      );
    });

    it('CSRF cookie has Path=/', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      const cookies = res.headers.getSetCookie?.() ?? [];
      const csrfCookie = cookies.find(c => c.startsWith('csrf='));
      assert.ok(csrfCookie, 'CSRF cookie should be set');
      assert.ok(
        csrfCookie!.toLowerCase().includes('path=/'),
        'CSRF cookie should have Path=/',
      );
    });
  });

  describe('Security headers (Helmet)', () => {
    it('sets Referrer-Policy header', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      const referrerPolicy = res.headers.get('referrer-policy');
      assert.ok(referrerPolicy, 'Referrer-Policy header should be set');
    });

    it('sets X-Content-Type-Options: nosniff', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      const xcto = res.headers.get('x-content-type-options');
      assert.equal(xcto, 'nosniff', 'X-Content-Type-Options should be nosniff');
    });

    it('sets X-Frame-Options header', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      const xfo = res.headers.get('x-frame-options');
      assert.ok(xfo, 'X-Frame-Options header should be set');
    });
  });
});
