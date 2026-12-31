/**
 * Integration tests for editor page routes and shared map thumbnails.
 * Tests GET /maps/new, GET /maps/:id/edit, GET /shared/:code/thumbnail.png.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, loginAsAdmin } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Editor Pages & Thumbnails', () => {
  let alice: TestClient;
  let admin: TestClient;

  before(async () => {
    await startServer();
    alice = await loginAsAlice(baseUrl);
    admin = await loginAsAdmin(baseUrl);
  });

  after(async () => {
    await stopServer();
  });

  describe('GET /:orgSlug/maps/new', () => {
    it('renders editor without auth', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/test-org/maps/new');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('editor') || html.includes('MetroMap') || html.includes('metromap'),
        'Should render editor page');
    });

    it('includes CSRF token in page for authenticated user', async () => {
      const res = await alice.get('/test-org/maps/new');
      assert.equal(res.status, 200);
      const html = await res.text();
      // The editor page should contain a CSRF token somewhere
      assert.ok(html.includes('csrf') || html.includes('CSRF') || html.includes('_csrf'),
        'Should include CSRF token');
    });
  });

  describe('brand of Mind the Skills Gap', () => {
    for (const page of ['maps/new', 'auth/login']) {
      it(`shows the brand bar in our own environment only: ${page}`, async () => {
        const own = await (await new TestClient(baseUrl).get(`/public/${page}`)).text();
        assert.ok(own.includes('class="brand-bar'));
        const other = await (await new TestClient(baseUrl).get(`/test-org/${page}`)).text();
        assert.ok(!other.includes('class="brand-bar') && !other.includes('class="brand-mark"'));
        assert.match(other, /(Made with|Gemaakt met) Metromap/);
      });
    }
  });

  describe('GET /:orgSlug/maps/:id/edit', () => {
    it('renders editor for own map', async () => {
      const res = await alice.get(`/test-org/maps/${ids.aliceMap1}/edit`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('Alice Map 1') || html.includes('editor'),
        'Should render editor with map data');
    });

    it('redirects unauthenticated user to login', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get(`/test-org/maps/${ids.aliceMap1}/edit`);
      assert.equal(res.status, 302);
      const location = res.headers.get('location') ?? '';
      assert.ok(location.includes('/auth/login'), `Expected login redirect, got: ${location}`);
    });

    it('returns 404 for non-existent map', async () => {
      const res = await alice.get('/test-org/maps/nonexistent-uuid/edit');
      assert.equal(res.status, 404);
    });

    it('returns 404 for map in different org', async () => {
      const res = await alice.get(`/test-org/maps/${ids.bobMap1}/edit`);
      assert.equal(res.status, 404);
    });

    it('returns 404 for non-owner (not admin)', async () => {
      // Bob's map in test-org-2, Alice authed in test-org
      // Alice tries to access bob's map through test-org → 404 (wrong org)
      const res = await alice.get(`/test-org/maps/${ids.bobMap1}/edit`);
      assert.equal(res.status, 404);
    });

    it('admin can edit any map in their org', async () => {
      const res = await admin.get(`/test-org/maps/${ids.aliceMap1}/edit`);
      assert.equal(res.status, 200);
    });
  });

  describe('GET /shared/:code/thumbnail.png', () => {
    it('returns 404 for shared map without thumbnail', async () => {
      // aliceSharedMap has no thumbnail set in fixtures
      const client = new TestClient(baseUrl);
      const res = await client.get('/shared/abc123def456abc123def456abc12345/thumbnail.png');
      assert.equal(res.status, 404);
    });

    it('returns PNG for shared map with thumbnail', async () => {
      // Add a thumbnail to the shared map
      const pngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      await prisma.mapProject.update({
        where: { id: ids.aliceSharedMap },
        data: { thumbnail: pngBase64 },
      });

      const client = new TestClient(baseUrl);
      const res = await client.get('/shared/abc123def456abc123def456abc12345/thumbnail.png');
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'image/png');

      // Restore
      await prisma.mapProject.update({
        where: { id: ids.aliceSharedMap },
        data: { thumbnail: null },
      });
    });

    it('returns 404 for non-existent share code', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/shared/nonexistent-code/thumbnail.png');
      assert.equal(res.status, 404);
    });
  });

  describe('Shared map page (/shared/:code)', () => {
    it('shared map page sets readOnly flag in HTML', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/shared/abc123def456abc123def456abc12345');
      assert.equal(res.status, 200);
      const html = await res.text();
      // The editor template should mark the page as read-only
      assert.ok(html.includes('__READ_ONLY__') || html.includes('readOnly'),
        'Shared map page should include read-only flag');
    });

    it('shared map includes SEO meta tags', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/shared/abc123def456abc123def456abc12345');
      assert.equal(res.status, 200);
      const html = await res.text();
      // Should include og:title or similar SEO metadata
      assert.ok(
        html.includes('og:title') || html.includes('Alice Shared Map'),
        'Shared map should include title or SEO tags',
      );
    });
  });

  describe('Editor page security', () => {
    it('editor page includes CSP nonce on script tags', async () => {
      const client = new TestClient(baseUrl);
      const res = await client.get('/test-org/maps/new');
      assert.equal(res.status, 200);
      const html = await res.text();
      // Nonce should be present on inline script tags
      assert.ok(html.includes('nonce='), 'Should include nonce attribute on script tags');
    });
  });
});
