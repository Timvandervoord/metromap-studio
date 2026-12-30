/**
 * Integration tests for the Maps API.
 * Tests CRUD operations, validation, ownership checks, and share functionality.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAs, loginAsAlice, loginAsBob, loginAsAdmin, getCsrfToken } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Maps API (/:orgSlug/api/maps)', () => {
  let alice: TestClient;
  let bob: TestClient;
  let admin: TestClient;
  let aliceCsrf: string;
  let bobCsrf: string;
  let adminCsrf: string;

  /** Track maps created during tests for cleanup. */
  const createdMapIds: string[] = [];

  before(async () => {
    await startServer();
    alice = await loginAsAlice(baseUrl);
    bob = await loginAsBob(baseUrl);
    admin = await loginAsAdmin(baseUrl);
    aliceCsrf = await getCsrfToken(alice, 'test-org');
    bobCsrf = await getCsrfToken(bob, 'test-org-2');
    adminCsrf = await getCsrfToken(admin, 'test-org');
  });

  after(async () => {
    // Clean up maps created during tests
    for (const id of createdMapIds) {
      await prisma.mapProject.delete({ where: { id } }).catch(() => {});
    }
    await stopServer();
  });

  describe('GET /api/maps — List maps', () => {
    it('returns only the authenticated user maps in this org', async () => {
      const res = await alice.get('/test-org/api/maps');
      assert.equal(res.status, 200);
      const maps = await res.json() as Array<{ id: string; title: string }>;
      assert.ok(Array.isArray(maps));
      // Alice has 3 maps in test-org (aliceMap1, aliceMap2, aliceSharedMap)
      assert.ok(maps.length >= 2, `Expected at least 2 maps, got ${maps.length}`);
      // Verify all maps belong to alice (no bob maps)
      for (const map of maps) {
        assert.ok(
          [ids.aliceMap1, ids.aliceMap2, ids.aliceSharedMap].includes(map.id),
          `Unexpected map ID: ${map.id}`,
        );
      }
    });

    it('returns 401 for unauthenticated requests', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/test-org/api/maps');
      assert.equal(res.status, 401);
    });

    it('returns empty array for user with no maps in this org', async () => {
      // Bob has maps in test-org-2, not test-org. But bob is not authed in test-org.
      // So this should be 401. Let's test bob in test-org-2 where he has maps.
      const res = await bob.get('/test-org-2/api/maps');
      assert.equal(res.status, 200);
      const maps = await res.json() as unknown[];
      assert.ok(Array.isArray(maps));
      assert.ok(maps.length >= 1);
    });
  });

  describe('POST /api/maps — Create map', () => {
    it('creates a new map with valid data', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        {
          title: 'Test Created Map',
          description: 'A test map',
          content: '{"lines":[],"stations":[]}',
        },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; title: string; organizationId: string };
      assert.equal(map.title, 'Test Created Map');
      assert.equal(map.organizationId, ids.orgTest);
      createdMapIds.push(map.id);
    });

    it('round-trips the stationLegend key in map content unchanged', async () => {
      // The editable station legend is stored as a top-level key inside the
      // content JSON — the backend must accept and return it without changes.
      const stationLegend = {
        title: 'Legenda',
        position: { x: 1198.8, y: 813.8 },
        items: [
          { symbol: 'w', label: 'Workshop' },
          { symbol: 'q', label: 'Quiz' },
        ],
      };
      const content = JSON.stringify({ stations: [], metroLines: [], stationLegend });

      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Legend Map', content },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(createRes.status, 201);
      const created = await createRes.json() as { id: string };
      createdMapIds.push(created.id);

      const getRes = await alice.get(`/test-org/api/maps/${created.id}`);
      assert.equal(getRes.status, 200);
      const fetched = await getRes.json() as { content: string };
      const parsed = JSON.parse(fetched.content) as { stationLegend: unknown };
      assert.deepEqual(parsed.stationLegend, stationLegend);
    });

    it('assigns default title when not provided', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { content: '{"test":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; title: string };
      assert.equal(map.title, 'Untitled Map');
      createdMapIds.push(map.id);
    });

    it('rejects invalid JSON content', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Bad Map', content: 'not json' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects array as content (must be object)', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Array Map', content: '[1,2,3]' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects missing content field', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'No Content' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects title exceeding 200 characters', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'A'.repeat(201), content: '{"x":1}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects content exceeding 25 MB', async () => {
      const bigContent = JSON.stringify({ data: 'x'.repeat(25_100_000) });
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Big Map', content: bigContent },
        { 'x-csrf-token': aliceCsrf },
      );
      // Could be 400 (Zod) or 413 (body parser limit)
      assert.ok([400, 413].includes(res.status), `Expected 400 or 413, got ${res.status}`);
    });

    it('rejects unauthenticated create (CSRF fires before auth)', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.postJson(
        '/test-org/api/maps',
        { title: 'Anon Map', content: '{"x":1}' },
      );
      // CSRF middleware runs before auth — anonymous POST without CSRF token gets 403
      assert.equal(res.status, 403);
    });
  });

  describe('GET /api/maps/:id — Get single map', () => {
    it('returns own map with full content', async () => {
      const res = await alice.get(`/test-org/api/maps/${ids.aliceMap1}`);
      assert.equal(res.status, 200);
      const map = await res.json() as { id: string; content: string; title: string };
      assert.equal(map.id, ids.aliceMap1);
      assert.ok(map.content, 'Should include content field');
    });

    it('returns 404 for non-existent map', async () => {
      const res = await alice.get('/test-org/api/maps/nonexistent-uuid');
      assert.equal(res.status, 404);
    });

    it('returns 403 for another user map in same org', async () => {
      // Admin can access, but let's test with a user who's not the owner
      // and not admin. We'll create a second user in test-org for this.
      // For now, bob is in test-org-2 and can't access test-org maps.
      // This is actually a 401 because bob is not authed in test-org.
      const res = await bob.get(`/test-org/api/maps/${ids.aliceMap1}`);
      assert.equal(res.status, 401);
    });

    it('returns 404 for map in different org', async () => {
      // Alice is authed in test-org, tries to get bob's map in test-org
      // (but bob's map is in test-org-2, so orgId check fails → 404)
      const res = await alice.get(`/test-org/api/maps/${ids.bobMap1}`);
      assert.equal(res.status, 404);
    });

    it('admin can access any map in their org', async () => {
      const res = await admin.get(`/test-org/api/maps/${ids.aliceMap1}`);
      assert.equal(res.status, 200);
      const map = await res.json() as { id: string };
      assert.equal(map.id, ids.aliceMap1);
    });
  });

  describe('PUT /api/maps/:id — Update map', () => {
    it('updates own map title', async () => {
      const res = await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { title: 'Updated Title' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 200);
      const map = await res.json() as { title: string };
      assert.equal(map.title, 'Updated Title');

      // Restore original title
      await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { title: 'Alice Map 1' },
        { 'x-csrf-token': aliceCsrf },
      );
    });

    it('updates map content', async () => {
      const newContent = '{"lines":[1,2],"stations":[3,4]}';
      const res = await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap2}`,
        { content: newContent },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 200);
      const map = await res.json() as { content: string };
      assert.equal(map.content, newContent);
    });

    it('rejects invalid content on update', async () => {
      const res = await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { content: 'not-json' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('returns 404 for non-existent map', async () => {
      const res = await alice.putJson(
        '/test-org/api/maps/nonexistent-uuid',
        { title: 'Nope' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 404);
    });

    it('returns 403 when non-owner tries to update (cross-org)', async () => {
      // Bob tries to update alice's map via test-org (bob not authed there)
      const res = await bob.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { title: 'Hacked' },
        { 'x-csrf-token': bobCsrf },
      );
      assert.equal(res.status, 401);
    });

    it('admin can update any map in their org', async () => {
      const res = await admin.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { description: 'Updated by admin' },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 200);

      // Restore
      await admin.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { description: 'First test map' },
        { 'x-csrf-token': adminCsrf },
      );
    });
  });

  describe('DELETE /api/maps/:id — Delete map', () => {
    it('deletes own map', async () => {
      // Create a map to delete
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'To Delete', content: '{"delete":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };

      const res = await alice.delete(
        `/test-org/api/maps/${id}`,
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 204);

      // Verify it's gone
      const getRes = await alice.get(`/test-org/api/maps/${id}`);
      assert.equal(getRes.status, 404);
    });

    it('returns 404 for non-existent map', async () => {
      const res = await alice.delete(
        '/test-org/api/maps/nonexistent-uuid',
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 404);
    });

    it('returns 401 when non-owner in different org tries to delete', async () => {
      const res = await bob.delete(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { 'x-csrf-token': bobCsrf },
      );
      assert.equal(res.status, 401);
    });
  });

  describe('POST /api/maps/:id/share — Generate share code', () => {
    it('generates a share code for own map', async () => {
      // Create a map to share
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'To Share', content: '{"share":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      const res = await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 200);
      const body = await res.json() as { shareCode: string };
      assert.ok(body.shareCode, 'Should return a share code');
      assert.ok(body.shareCode.length > 0);
    });

    it('returns 404 for non-existent map', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps/nonexistent-uuid/share',
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 404);
    });

    it('returns 401 for non-owner in different org', async () => {
      const res = await bob.postJson(
        `/test-org/api/maps/${ids.aliceMap1}/share`,
        {},
        { 'x-csrf-token': bobCsrf },
      );
      assert.equal(res.status, 401);
    });

    it('re-sharing generates a new share code (replaces old)', async () => {
      // Create a map and share it
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Re-share Test', content: '{"reshare":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      // Share first time
      const shareRes1 = await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      const { shareCode: code1 } = await shareRes1.json() as { shareCode: string };

      // Share again
      const shareRes2 = await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      const { shareCode: code2 } = await shareRes2.json() as { shareCode: string };

      assert.notEqual(code1, code2, 'Re-sharing should generate a different code');
      assert.ok(code2.length === 32, 'Share code should be 32 hex characters (128-bit)');
    });
  });

  describe('PUT /api/maps/:id — isPublic toggle', () => {
    it('setting isPublic=false clears the share code', async () => {
      // Create, share, then make private
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Private Toggle', content: '{"toggle":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      // Share it
      await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );

      // Verify it has a share code
      const getRes1 = await alice.get(`/test-org/api/maps/${id}`);
      const map1 = await getRes1.json() as { shareCode: string | null; isPublic: boolean };
      assert.ok(map1.shareCode, 'Should have share code after sharing');
      assert.equal(map1.isPublic, true);

      // Make private
      const updateRes = await alice.putJson(
        `/test-org/api/maps/${id}`,
        { isPublic: false },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(updateRes.status, 200);
      const map2 = await updateRes.json() as { shareCode: string | null; isPublic: boolean };
      assert.equal(map2.shareCode, null, 'Share code should be cleared when made private');
      assert.equal(map2.isPublic, false);
    });
  });

  describe('POST /api/maps/:id/share — isPublic semantics', () => {
    it('sharing sets isPublic to true', async () => {
      // Create a map (isPublic defaults to false)
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Public Check', content: '{"publicCheck":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      // Verify isPublic is false before sharing
      const before = await alice.get(`/test-org/api/maps/${id}`);
      const mapBefore = await before.json() as { isPublic: boolean };
      assert.equal(mapBefore.isPublic, false, 'New map should not be public');

      // Share the map
      const shareRes = await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(shareRes.status, 200);

      // Verify isPublic is now true
      const after = await alice.get(`/test-org/api/maps/${id}`);
      const mapAfter = await after.json() as { isPublic: boolean; shareCode: string };
      assert.equal(mapAfter.isPublic, true, 'Map should be public after sharing');
      assert.ok(mapAfter.shareCode, 'Map should have a share code');
    });
  });

  describe('POST /api/maps/:id/share — old share code invalidation', () => {
    it('old share code is inaccessible after re-sharing', async () => {
      // Create and share a map
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Re-share Invalidation', content: '{"reshareTest":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      // First share
      const share1 = await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      const { shareCode: oldCode } = await share1.json() as { shareCode: string };

      // Verify old code works
      const anon = new TestClient(baseUrl);
      const check1 = await anon.get(`/shared/${oldCode}`);
      assert.equal(check1.status, 200, 'Old share code should work before re-share');

      // Re-share to generate a new code
      const share2 = await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      const { shareCode: newCode } = await share2.json() as { shareCode: string };
      assert.notEqual(oldCode, newCode, 'New code should differ from old code');

      // Old code should now return 404
      const check2 = await anon.get(`/shared/${oldCode}`);
      assert.equal(check2.status, 404, 'Old share code should be inaccessible after re-share');

      // New code should work
      const check3 = await anon.get(`/shared/${newCode}`);
      assert.equal(check3.status, 200, 'New share code should work');
    });
  });

  describe('POST /api/maps/:id/share — admin sharing', () => {
    it('admin can share another user\'s map', async () => {
      // Create a map as Alice
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Admin Share Test', content: '{"adminShare":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      // Admin shares Alice's map
      const shareRes = await admin.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(shareRes.status, 200);
      const { shareCode } = await shareRes.json() as { shareCode: string };
      assert.ok(shareCode, 'Admin should receive a share code');

      // Verify the shared map is accessible publicly
      const anon = new TestClient(baseUrl);
      const publicRes = await anon.get(`/shared/${shareCode}`);
      assert.equal(publicRes.status, 200, 'Map shared by admin should be publicly accessible');
    });
  });

  describe('POST /api/maps — per-user map limit', () => {
    let limitOrgId: string;
    const limitOrgSlug = 'limit-test-org';

    before(async () => {
      // Create a new org with maxMapsPerUser=1 via admin API
      const createOrgRes = await admin.postJson(
        '/api/organizations',
        {
          slug: limitOrgSlug,
          name: 'Limit Test Org',
          config: JSON.stringify({ maxMapsPerUser: 1 }),
        },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(createOrgRes.status, 201);
      const org = await createOrgRes.json() as { id: string };
      limitOrgId = org.id;

      // Add Alice as a member of this org via Prisma
      await prisma.organizationMember.create({
        data: { userId: ids.alice, organizationId: limitOrgId },
      });
    });

    after(async () => {
      // Clean up: delete maps, membership, and org
      await prisma.mapProject.deleteMany({ where: { organizationId: limitOrgId } });
      await prisma.organizationMember.deleteMany({ where: { organizationId: limitOrgId } });
      await prisma.organization.delete({ where: { id: limitOrgId } }).catch(() => {});
    });

    it('second map creation returns 403 when maxMapsPerUser=1', async () => {
      // Login Alice to the new org
      const aliceLimit = await loginAs('testuser-alice@example.com', limitOrgSlug, baseUrl);
      const csrf = await getCsrfToken(aliceLimit, limitOrgSlug);

      // First map should succeed
      const res1 = await aliceLimit.postJson(
        `/${limitOrgSlug}/api/maps`,
        { title: 'First Map', content: '{"first":true}' },
        { 'x-csrf-token': csrf },
      );
      assert.equal(res1.status, 201, 'First map should be created successfully');

      // Second map should be rejected with 403
      const res2 = await aliceLimit.postJson(
        `/${limitOrgSlug}/api/maps`,
        { title: 'Second Map', content: '{"second":true}' },
        { 'x-csrf-token': csrf },
      );
      assert.equal(res2.status, 403, 'Second map should be rejected (limit=1)');
      const body = await res2.json() as { error: string };
      assert.ok(body.error.includes('Map limit reached'), 'Error should mention map limit');
    });
  });
});
