/**
 * Integration tests for global routes: health check, redirects, legacy compat.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Global routes', () => {
  let client: TestClient;

  before(async () => {
    await startServer();
    client = new TestClient(baseUrl);
  });

  after(async () => {
    await stopServer();
  });

  describe('GET /health', () => {
    it('returns 200 with status ok', async () => {
      const res = await client.get('/health');
      assert.equal(res.status, 200);
      const body = await res.json() as { status: string };
      assert.equal(body.status, 'ok');
    });
  });

  // Docker probes /health every 30 s and every page pulls dozens of static
  // assets. Each of those used to create (or touch) a row in sessions.db.
  describe('Session creation', () => {
    const setCookieNames = (res: Response) =>
      (res.headers.getSetCookie?.() ?? []).map(c => c.split('=')[0]);

    it('GET /health sets no cookies', async () => {
      const res = await new TestClient(baseUrl).get('/health');
      assert.equal(res.status, 200);
      assert.deepEqual(setCookieNames(res), []);
    });

    it('static assets set no cookies', async () => {
      for (const path of ['/js/map-orchestrator.js', '/frontend/sources/application.js', '/css/editor.css']) {
        const res = await new TestClient(baseUrl).get(path);
        assert.equal(res.status, 200, `${path} should be served`);
        assert.deepEqual(setCookieNames(res), [], `${path} should not create a session`);
        await res.arrayBuffer();
      }
    });

    it('editor page still issues session and CSRF cookies (anonymous login needs both)', async () => {
      const res = await new TestClient(baseUrl).get('/public/maps/new');
      assert.equal(res.status, 200);
      const names = setCookieNames(res);
      assert.ok(names.includes('connect.sid'), `session cookie expected, got ${names}`);
      assert.ok(names.includes('csrf'), `CSRF cookie expected, got ${names}`);
    });
  });

  describe('GET /', () => {
    it('redirects to /public/maps/new', async () => {
      const res = await client.get('/');
      assert.equal(res.status, 302);
      assert.ok(
        res.headers.get('location')?.endsWith('/public/maps/new'),
        `Expected redirect to /public/maps/new, got: ${res.headers.get('location')}`,
      );
    });
  });

  describe('Legacy backward-compat redirects', () => {
    it('GET /maps/new → 301 /public/maps/new', async () => {
      const res = await client.get('/maps/new');
      assert.equal(res.status, 301);
      assert.ok(res.headers.get('location')?.endsWith('/public/maps/new'));
    });

    it('GET /maps → 301 /public/maps/new', async () => {
      const res = await client.get('/maps');
      assert.equal(res.status, 301);
      assert.ok(res.headers.get('location')?.endsWith('/public/maps/new'));
    });

    it('GET /maps/:id/edit → 301 /public/maps/:id/edit', async () => {
      const res = await client.get('/maps/some-uuid/edit');
      assert.equal(res.status, 301);
      assert.ok(res.headers.get('location')?.endsWith('/public/maps/some-uuid/edit'));
    });

    it('GET /maps/shared/:code → 301 /shared/:code', async () => {
      const res = await client.get('/maps/shared/abc123');
      assert.equal(res.status, 301);
      assert.ok(res.headers.get('location')?.endsWith('/shared/abc123'));
    });
  });

  describe('Org landing page', () => {
    it('GET /:orgSlug/ redirects to /:orgSlug/maps/new', async () => {
      const res = await client.get('/test-org/');
      assert.equal(res.status, 302);
      assert.ok(res.headers.get('location')?.includes('/test-org/maps/new'));
    });

    it('GET /:orgSlug/maps redirects to /:orgSlug/maps/new', async () => {
      const res = await client.get('/test-org/maps');
      assert.equal(res.status, 302);
      assert.ok(res.headers.get('location')?.includes('/test-org/maps/new'));
    });
  });

  describe('Unknown org slug', () => {
    it('returns 404 for non-existent organization', async () => {
      const res = await client.get('/nonexistent-org/maps/new');
      assert.equal(res.status, 404);
    });
  });

  describe('GET /org-canvas/:slug', () => {
    it('returns 404 for org without custom canvas', async () => {
      const res = await client.get('/org-canvas/test-org');
      assert.equal(res.status, 404);
    });

    it('returns SVG content for org with custom canvas', async () => {
      const testSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100"/></svg>';
      // Set custom canvas on test-org
      await prisma.organization.update({
        where: { id: ids.orgTest },
        data: { defaultCanvasSvg: testSvg },
      });

      const res = await client.get('/org-canvas/test-org');
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('content-type')?.includes('image/svg+xml'));
      const body = await res.text();
      assert.ok(body.includes('<svg'), 'Response should contain SVG content');
      assert.ok(body.includes('<rect'), 'Response should contain rect element');

      // Cleanup
      await prisma.organization.update({
        where: { id: ids.orgTest },
        data: { defaultCanvasSvg: null },
      });
    });

    it('returns 404 for non-existent org slug', async () => {
      const res = await client.get('/org-canvas/nonexistent-org');
      assert.equal(res.status, 404);
    });
  });

  describe('404 handler', () => {
    it('returns 404 for completely unknown paths', async () => {
      const res = await client.get('/this/path/does/not/exist');
      assert.equal(res.status, 404);
    });
  });
});
