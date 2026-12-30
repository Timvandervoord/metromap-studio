/**
 * Integration tests for shared map functionality.
 * Tests the global /shared/:code route that renders public maps.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { ids, prisma } from '../helpers/fixtures.js';
import { loginAsAlice, loginAsBob } from '../helpers/auth.js';

/** Share code of `aliceSharedMap`, owned by Alice and living in `test-org`. */
const SHARE_CODE = 'abc123def456abc123def456abc12345';

describe('Shared Maps (/shared/:code)', () => {
  let client: TestClient;

  before(async () => {
    await startServer();
    client = new TestClient(baseUrl);
  });

  after(async () => {
    await stopServer();
  });

  describe('GET /shared/:code', () => {
    it('renders a shared map with valid share code', async () => {
      // The aliceSharedMap has shareCode 'abc123def456abc123def456abc12345'
      const res = await client.get('/shared/abc123def456abc123def456abc12345');
      // Should render the editor page (200)
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('Alice Shared Map') || html.includes('metromap'),
        'Should render editor page with map content');
    });

    it('returns 404 for non-existent share code', async () => {
      const res = await client.get('/shared/nonexistent-code');
      assert.equal(res.status, 404);
    });

    it('does not require authentication', async () => {
      // Shared maps are public — no session needed
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/shared/abc123def456abc123def456abc12345');
      assert.equal(res.status, 200);
    });

    it('returns 404 for non-public map share code', async () => {
      // Create a map with shareCode but isPublic=false
      const privateMap = await prisma.mapProject.create({
        data: {
          title: 'Private Shared Map',
          content: '{"private":true}',
          ownerId: ids.alice,
          organizationId: ids.orgTest,
          shareCode: 'private-share-code-test-12345678',
          isPublic: false,
        },
      });

      const res = await client.get('/shared/private-share-code-test-12345678');
      assert.equal(res.status, 404);

      // Cleanup
      await prisma.mapProject.delete({ where: { id: privateMap.id } });
    });

    it('is strictly view-only: no toolbar, login, save or share UI', async () => {
      const res = await client.get('/shared/abc123def456abc123def456abc12345');
      assert.equal(res.status, 200);
      const html = await res.text();

      // Editing UI must be absent
      assert.ok(!html.includes('id="moveTool"'), 'Tool dock should not render');
      assert.ok(!html.includes('id="loginModal"'), 'Login modal should not render');
      assert.ok(!html.includes('id="saveMapModal"'), 'Save modal should not render');
      assert.ok(!html.includes('id="shareModal"'), 'Share modal should not render');
      assert.ok(!html.includes('id="btn-share-readonly"'), 'Read-only share button is removed');
      assert.ok(!html.includes('id="btn-save"'), 'Save button should not render');
      assert.ok(!html.includes('id="logoUpload"'), 'Upload inputs should not render');

      // AGPL: everyone who uses the server is offered the source
      assert.match(html, /id="sourceLink" href="https:\/\/[^"]+"/);

      // Viewing + export UI must remain
      assert.ok(html.includes('metroMapDownloadPNG'), 'PNG export stays available');
      assert.ok(html.includes('metroMapDownloadSVG'), 'SVG export stays available');
      assert.ok(html.includes('metroMapDownloadJSON'), 'JSON export stays available');
      assert.ok(html.includes('window.__READ_ONLY__ = true'), 'Read-only flag is set');

      // Edit-a-copy entry point must be present
      assert.ok(
        html.includes('href="/shared/abc123def456abc123def456abc12345/copy"'),
        'Edit-a-copy button links to the copy route',
      );
    });

    it('renders shared map with org config from map organization', async () => {
      // Set a custom config on test-org
      await prisma.organization.update({
        where: { id: ids.orgTest },
        data: { config: JSON.stringify({ brandColor: '#ff0000' }) },
      });

      const res = await client.get('/shared/abc123def456abc123def456abc12345');
      assert.equal(res.status, 200);
      const html = await res.text();
      // The shared map should include org config
      assert.ok(html.includes('__ORG_CONFIG__'),
        'Shared map should inject the org config');

      // Restore
      await prisma.organization.update({
        where: { id: ids.orgTest },
        data: { config: '{}' },
      });
    });
  });

  describe('GET /shared/:code/copy', () => {
    it('opens the editor in normal edit mode with the map content but no map id', async () => {
      const res = await client.get('/shared/abc123def456abc123def456abc12345/copy');
      assert.equal(res.status, 200);
      const html = await res.text();

      // Normal edit mode: full editor UI, not read-only
      assert.ok(html.includes('window.__READ_ONLY__ = false'), 'Copy page is not read-only');
      assert.ok(html.includes('id="moveTool"'), 'Tool dock renders');
      assert.ok(html.includes('id="loginModal"'), 'Login modal renders (needed to save)');
      assert.ok(html.includes('id="btn-save"'), 'Save button renders');

      // Copy semantics: content is loaded, but there is no map id — the first
      // save must POST a brand-new map instead of updating the original
      assert.ok(html.includes('__INITIAL_DATA__'), 'Map content is injected');
      assert.ok(!html.includes('__MAP_ID__'), 'No map id — save creates a new map');
      assert.ok(html.includes('window.__COPY_TITLE__'), 'Save modal title prefill is injected');
      assert.ok(html.includes('Kopie van'), 'Prefill title marks the map as a copy');

      // The welcome screen must never appear on the copy page: it only shows
      // when __IS_NEW_MAP__ is true, which requires map === null server-side
      assert.ok(html.includes('window.__IS_NEW_MAP__ = false'),
        'Copy page is not a new map — welcome modal stays hidden');
    });

    it('does not require authentication', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/shared/abc123def456abc123def456abc12345/copy');
      assert.equal(res.status, 200);
    });

    it('returns 404 for non-existent share code', async () => {
      const res = await client.get('/shared/nonexistent-code/copy');
      assert.equal(res.status, 404);
    });

    it('returns 404 for non-public map share code', async () => {
      const privateMap = await prisma.mapProject.create({
        data: {
          title: 'Private Map Copy Attempt',
          content: '{"private":true}',
          ownerId: ids.alice,
          organizationId: ids.orgTest,
          shareCode: 'private-copy-test-code-123456789',
          isPublic: false,
        },
      });

      const res = await client.get('/shared/private-copy-test-code-123456789/copy');
      assert.equal(res.status, 404);

      await prisma.mapProject.delete({ where: { id: privateMap.id } });
    });
  });

  /**
   * The /shared/... routes are global — they sit outside the `/:orgSlug` router
   * and therefore outside `resolveOrganization` + `attachOrgUser`. They must
   * resolve the logged-in user for the map's own organization themselves,
   * otherwise a logged-in visitor is rendered as anonymous and has to log in
   * again before saving or sharing their copy.
   */
  describe('Session recognition on global shared routes', () => {
    it('recognises a visitor logged into the map\'s organization on the copy page', async () => {
      const alice = await loginAsAlice(baseUrl);

      const res = await alice.get(`/shared/${SHARE_CODE}/copy`);
      assert.equal(res.status, 200);
      const html = await res.text();

      assert.ok(!html.includes('window.__USER__ = null'),
        'Logged-in visitor must not be injected as anonymous');
      assert.ok(html.includes('testuser-alice@example.com'),
        'The authenticated user should be injected into the page');
    });

    it('recognises the same visitor on the read-only shared view', async () => {
      const alice = await loginAsAlice(baseUrl);

      const res = await alice.get(`/shared/${SHARE_CODE}`);
      assert.equal(res.status, 200);
      const html = await res.text();

      assert.ok(!html.includes('window.__USER__ = null'),
        'Logged-in visitor must not be injected as anonymous');

      // Read-only stays read-only: no editing or account UI is rendered
      assert.ok(!html.includes('id="loginModal"'), 'Login modal still absent');
      assert.ok(!html.includes('id="btn-save"'), 'Save button still absent');
    });

    it('keeps per-org isolation: a login for another org does not count', async () => {
      // Bob is a member of test-org-2; the shared map lives in test-org
      const bob = await loginAsBob(baseUrl);

      const res = await bob.get(`/shared/${SHARE_CODE}/copy`);
      assert.equal(res.status, 200);
      const html = await res.text();

      assert.ok(html.includes('window.__USER__ = null'),
        'A session for a different org must not authenticate this page');
      assert.ok(!html.includes('testuser-bob@example.com'),
        'The other org\'s user must not leak into the page');
    });

    it('leaves anonymous visitors anonymous', async () => {
      const anon = new TestClient(baseUrl);

      const res = await anon.get(`/shared/${SHARE_CODE}/copy`);
      assert.equal(res.status, 200);
      const html = await res.text();

      assert.ok(html.includes('window.__USER__ = null'), 'Anonymous visitor stays anonymous');
    });
  });

  describe('GET /shared/:code/thumbnail.png', () => {
    // A small valid 1x1 red PNG as a base64 data URL
    const TINY_PNG_BASE64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

    it('returns PNG for shared map with thumbnail', async () => {
      // Set thumbnail on the shared map directly via Prisma
      await prisma.mapProject.update({
        where: { id: ids.aliceSharedMap },
        data: { thumbnail: TINY_PNG_DATA_URL },
      });

      const res = await client.get('/shared/abc123def456abc123def456abc12345/thumbnail.png');
      assert.equal(res.status, 200);

      const contentType = res.headers.get('content-type');
      assert.ok(contentType?.includes('image/png'), `Expected image/png, got ${contentType}`);

      const cacheControl = res.headers.get('cache-control');
      assert.ok(cacheControl?.includes('public'), 'Should have public cache-control');
      assert.ok(cacheControl?.includes('max-age=3600'), 'Should have max-age=3600');

      // Verify the response body is a valid PNG buffer (check PNG magic bytes)
      const arrayBuffer = await res.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      assert.ok(bytes.length > 0, 'Response body should not be empty');
      // PNG magic bytes: 137 80 78 71 13 10 26 10
      assert.equal(bytes[0], 137, 'First byte should be PNG signature');
      assert.equal(bytes[1], 80, 'Second byte should be P');

      // Cleanup: remove thumbnail
      await prisma.mapProject.update({
        where: { id: ids.aliceSharedMap },
        data: { thumbnail: null },
      });
    });

    it('returns 404 for shared map without thumbnail', async () => {
      // Ensure the shared map has no thumbnail
      await prisma.mapProject.update({
        where: { id: ids.aliceSharedMap },
        data: { thumbnail: null },
      });

      const res = await client.get('/shared/abc123def456abc123def456abc12345/thumbnail.png');
      assert.equal(res.status, 404);
    });

    it('returns 404 for non-existent share code', async () => {
      const res = await client.get('/shared/nonexistent-code-here-00000/thumbnail.png');
      assert.equal(res.status, 404);
    });

    it('returns 404 for private (non-public) map', async () => {
      // Create a map with a share code but isPublic=false and a thumbnail
      const privateMap = await prisma.mapProject.create({
        data: {
          title: 'Private Map With Thumbnail',
          content: '{"private":true}',
          thumbnail: TINY_PNG_DATA_URL,
          ownerId: ids.alice,
          organizationId: ids.orgTest,
          shareCode: 'private-thumb-test-code-12345678',
          isPublic: false,
        },
      });

      const res = await client.get('/shared/private-thumb-test-code-12345678/thumbnail.png');
      assert.equal(res.status, 404);

      // Cleanup
      await prisma.mapProject.delete({ where: { id: privateMap.id } });
    });
  });
});
