/**
 * Integration tests for security: XSS prevention, strict schema validation,
 * map limits, default org deletion prevention, duplicate slug rejection.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, loginAsAdmin, getCsrfToken } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Security & Edge Cases', () => {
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

  describe('XSS prevention in map fields', () => {
    it('stores script tags in title without executing them', async () => {
      const xssTitle = '<script>alert("xss")</script>';
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: xssTitle, content: '{"test":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; title: string };
      createdMapIds.push(map.id);
      assert.equal(map.title, xssTitle, 'Title stored as-is in JSON API response');
    });

    it('stores script tags in description without executing them', async () => {
      const xssDesc = '<img onerror="alert(1)" src="x">';
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'XSS Test', description: xssDesc, content: '{"test":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; description: string };
      createdMapIds.push(map.id);
      assert.equal(map.description, xssDesc);
    });

    it('editor page uses safeJsonForScript for map data injection', async () => {
      // Create a map with XSS payload in title
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: '</script><script>alert(1)</script>', content: '{"xss":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      // Load the editor page
      const pageRes = await alice.get(`/test-org/maps/${id}/edit`);
      assert.equal(pageRes.status, 200);
      const html = await pageRes.text();

      // The raw </script> tag should NOT appear in the HTML
      // safeJsonForScript replaces < with \u003c
      assert.ok(!html.includes('</script><script>alert(1)</script>'),
        'Raw XSS payload should not appear in HTML output');
    });
  });

  describe('Strict schema validation (.strict())', () => {
    it('rejects extra fields on map create', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Test', content: '{"x":1}', malicious: 'data' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400, 'Should reject unknown fields');
    });

    it('rejects extra fields on map update', async () => {
      const res = await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { title: 'Valid', ownerId: 'hacked-id' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400, 'Should reject ownerId override attempt');
    });
  });

  describe('Per-user map limit', () => {
    it('rejects map creation when user reaches limit', async () => {
      // Set maxMapsPerUser to 1 — Alice already has 3 maps, so she's over the limit
      await admin.putJson(
        `/api/organizations/${ids.orgTest}`,
        { config: JSON.stringify({ maxMapsPerUser: 1 }) },
        { 'x-csrf-token': adminCsrf },
      );

      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Should be rejected', content: '{"limited":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 403);
      const body = await res.json() as { error: string };
      assert.ok(body.error.includes('Map limit reached'));

      // Restore config
      await admin.putJson(
        `/api/organizations/${ids.orgTest}`,
        { config: '{}' },
        { 'x-csrf-token': adminCsrf },
      );
    });
  });

  describe('Default org deletion prevention', () => {
    it('cannot delete the default organization via API', async () => {
      const res = await admin.delete(
        `/api/organizations/${ids.orgPublic}`,
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 400);
      const body = await res.json() as { error: string };
      assert.equal(body.error, 'Cannot delete the default organization');
    });
  });

  describe('Duplicate slug rejection', () => {
    it('cannot create org with existing slug', async () => {
      const res = await admin.postJson(
        '/api/organizations',
        { slug: 'test-org', name: 'Duplicate' },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 409);
      const body = await res.json() as { error: string };
      assert.ok(body.error.includes('already exists'));
    });
  });

  describe('Org config injection into editor', () => {
    it('editor page includes org config as __ORG_CONFIG__', async () => {
      // Update test-org config
      await admin.putJson(
        `/api/organizations/${ids.orgTest}`,
        { config: JSON.stringify({ maxMapsPerUser: 50, testKey: 'testValue' }) },
        { 'x-csrf-token': adminCsrf },
      );

      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('__ORG_CONFIG__'),
        'Editor should inject org config');

      // Restore config
      await admin.putJson(
        `/api/organizations/${ids.orgTest}`,
        { config: '{}' },
        { 'x-csrf-token': adminCsrf },
      );
    });
  });

  describe('Content-Type enforcement', () => {
    it('JSON API rejects non-JSON content type', async () => {
      const res = await alice.request('/test-org/api/maps', {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          'x-csrf-token': aliceCsrf,
        },
        body: '{"title":"test","content":"{}"}',
      });
      // Should fail — body parser won't parse text/plain as JSON
      assert.ok([400, 415].includes(res.status),
        `Expected 400 or 415, got ${res.status}`);
    });
  });

  describe('Admin cannot delete self via API', () => {
    it('DELETE /admin/api/users/:id rejects self-deletion', async () => {
      const res = await admin.delete(
        `/admin/api/users/${ids.admin}`,
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 400);
    });
  });

  describe('Security headers (Helmet)', () => {
    it('sets Content-Security-Policy header', async () => {
      const anonClient = new TestClient(baseUrl);
      const res = await anonClient.get('/health');
      const csp = res.headers.get('content-security-policy');
      assert.ok(csp, 'CSP header should be present');
      assert.ok(csp.includes("default-src 'self'"), 'CSP should include default-src');
    });

    it('sets X-Content-Type-Options: nosniff', async () => {
      const anonClient = new TestClient(baseUrl);
      const res = await anonClient.get('/health');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    });

    it('sets X-Frame-Options header', async () => {
      const anonClient = new TestClient(baseUrl);
      const res = await anonClient.get('/health');
      const xfo = res.headers.get('x-frame-options');
      assert.ok(xfo, 'X-Frame-Options should be present');
    });

    it('sets Strict-Transport-Security header', async () => {
      const anonClient = new TestClient(baseUrl);
      const res = await anonClient.get('/health');
      // Helmet sets HSTS even in non-production
      const hsts = res.headers.get('strict-transport-security');
      assert.ok(hsts, 'HSTS header should be present');
    });
  });

  describe('Thumbnail size limit', () => {
    it('rejects thumbnail exceeding 200 KB on create', async () => {
      const bigThumbnail = 'data:image/png;base64,' + 'A'.repeat(210_000);
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Big Thumb', content: '{"x":1}', thumbnail: bigThumbnail },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400, 'Should reject oversized thumbnail');
    });

    it('rejects thumbnail exceeding 200 KB on update', async () => {
      const bigThumbnail = 'data:image/png;base64,' + 'A'.repeat(210_000);
      const res = await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { thumbnail: bigThumbnail },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400, 'Should reject oversized thumbnail on update');
    });

    it('accepts valid thumbnail under 200 KB', async () => {
      const smallThumbnail = 'data:image/png;base64,' + 'A'.repeat(1000);
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Small Thumb', content: '{"x":1}', thumbnail: smallThumbnail },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; thumbnail: string };
      createdMapIds.push(map.id);
      assert.equal(map.thumbnail, smallThumbnail);
    });
  });

  describe('Description max length', () => {
    it('rejects description exceeding 1000 characters', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Long Desc', content: '{"x":1}', description: 'D'.repeat(1001) },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });
  });

  describe('Map list excludes content field', () => {
    it('GET /api/maps response does not include content', async () => {
      const res = await alice.get('/test-org/api/maps');
      assert.equal(res.status, 200);
      const maps = await res.json() as Array<Record<string, unknown>>;
      assert.ok(maps.length > 0);
      for (const map of maps) {
        assert.equal(map.content, undefined, 'List response should not include content');
      }
    });
  });
});
