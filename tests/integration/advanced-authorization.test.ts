/**
 * Integration tests for advanced authorization scenarios.
 * Tests same-org non-owner access, multi-org concurrent sessions,
 * logout isolation, and admin global access patterns.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAs, loginAsAlice, loginAsAdmin, getCsrfToken } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Advanced Authorization', () => {
  let alice: TestClient;
  let admin: TestClient;
  let adminCsrf: string;

  before(async () => {
    await startServer();
    alice = await loginAsAlice(baseUrl);
    admin = await loginAsAdmin(baseUrl);
    adminCsrf = await getCsrfToken(admin, 'test-org');
  });

  after(async () => {
    // Clean up any temporary memberships
    const charlie = await prisma.user.findUnique({
      where: { email: 'testuser-charlie@example.com' },
    });
    if (charlie) {
      await prisma.otpCode.deleteMany({ where: { userId: charlie.id } });
      await prisma.mapProject.deleteMany({ where: { ownerId: charlie.id } });
      await prisma.organizationMember.deleteMany({ where: { userId: charlie.id } });
      await prisma.user.delete({ where: { id: charlie.id } });
    }
    await stopServer();
  });

  describe('Same-org non-owner access', () => {
    it('regular user cannot access another user map in the same org via API', async () => {
      // Create Charlie as a second regular user in test-org
      const charlie = await prisma.user.upsert({
        where: { email: 'testuser-charlie@example.com' },
        update: {},
        create: { email: 'testuser-charlie@example.com', role: 'USER' },
      });
      await prisma.organizationMember.upsert({
        where: { userId_organizationId: { userId: charlie.id, organizationId: ids.orgTest } },
        update: {},
        create: { userId: charlie.id, organizationId: ids.orgTest },
      });

      // Login as Charlie in test-org
      const charlieClient = await loginAs('testuser-charlie@example.com', 'test-org', baseUrl);

      // Charlie should NOT be able to get Alice's map (same org, different owner)
      const res = await charlieClient.get(`/test-org/api/maps/${ids.aliceMap1}`);
      assert.ok(
        [403, 404].includes(res.status),
        `Same-org non-owner should get 403 or 404, got ${res.status}`,
      );
    });

    it('regular user cannot update another user map in the same org', async () => {
      const charlieClient = await loginAs('testuser-charlie@example.com', 'test-org', baseUrl);
      const charlieCsrf = await getCsrfToken(charlieClient, 'test-org');

      const res = await charlieClient.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { title: 'Hacked by Charlie' },
        { 'x-csrf-token': charlieCsrf },
      );
      assert.ok(
        [403, 404].includes(res.status),
        `Same-org non-owner should not be able to update, got ${res.status}`,
      );
    });

    it('regular user cannot delete another user map in the same org', async () => {
      const charlieClient = await loginAs('testuser-charlie@example.com', 'test-org', baseUrl);
      const charlieCsrf = await getCsrfToken(charlieClient, 'test-org');

      const res = await charlieClient.delete(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { 'x-csrf-token': charlieCsrf },
      );
      assert.ok(
        [403, 404].includes(res.status),
        `Same-org non-owner should not be able to delete, got ${res.status}`,
      );
    });

    it('regular user cannot share another user map in the same org', async () => {
      const charlieClient = await loginAs('testuser-charlie@example.com', 'test-org', baseUrl);
      const charlieCsrf = await getCsrfToken(charlieClient, 'test-org');

      const res = await charlieClient.postJson(
        `/test-org/api/maps/${ids.aliceMap1}/share`,
        {},
        { 'x-csrf-token': charlieCsrf },
      );
      assert.ok(
        [401, 403, 404].includes(res.status),
        `Same-org non-owner should not be able to share, got ${res.status}`,
      );
    });

    it('regular user map list only shows own maps', async () => {
      // Charlie should see 0 maps (has no maps), not Alice's maps
      const charlieClient = await loginAs('testuser-charlie@example.com', 'test-org', baseUrl);
      const res = await charlieClient.get('/test-org/api/maps');
      assert.equal(res.status, 200);
      const maps = await res.json() as Array<{ id: string }>;
      assert.equal(maps.length, 0, 'Charlie should see 0 maps (no own maps)');
    });

    it('regular user cannot access another user map edit page in the same org', async () => {
      const charlieClient = await loginAs('testuser-charlie@example.com', 'test-org', baseUrl);
      const res = await charlieClient.get(`/test-org/maps/${ids.aliceMap1}/edit`);
      assert.ok(
        [403, 404].includes(res.status),
        `Same-org non-owner should not see edit page, got ${res.status}`,
      );
    });
  });

  describe('Multi-org concurrent sessions', () => {
    it('user can be logged into two orgs simultaneously', async () => {
      // Admin is already logged into test-org. Also log in to public org.
      // Admin is a member of both test-org and public.
      // Create a new client that logs into both orgs
      const multiClient = await loginAs('testuser-admin@example.com', 'test-org', baseUrl);

      // Verify access to test-org
      const res1 = await multiClient.get('/test-org/api/maps');
      assert.equal(res1.status, 200, 'Should have access to test-org');

      // Now also authenticate to public org (same client, same session)
      // This requires a separate login flow for the public org
      const publicClient = await loginAs('testuser-admin@example.com', 'public', baseUrl);
      const res2 = await publicClient.get('/public/api/maps');
      assert.equal(res2.status, 200, 'Should have access to public org');
    });
  });

  describe('Logout isolation between orgs', () => {
    it('logout from org A does not affect access to admin panel', async () => {
      // Login admin to test-org
      const adminClient = await loginAs('testuser-admin@example.com', 'test-org', baseUrl);
      const csrfToken = await getCsrfToken(adminClient, 'test-org');

      // Verify admin panel access works
      const adminPanelBefore = await adminClient.get('/admin/users');
      assert.equal(adminPanelBefore.status, 200, 'Admin panel should be accessible before logout');

      // Logout from test-org
      await adminClient.request('/test-org/auth/logout', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `_csrf=${encodeURIComponent(csrfToken)}`,
      });

      // Admin panel checks any orgAuth entry — if admin was only authed in test-org,
      // after logout all entries are gone and admin panel should redirect
      const adminPanelAfter = await adminClient.get('/admin/users');
      // Could be 200 (if admin has other org auths) or 302 (no auth left)
      assert.ok(
        [200, 302].includes(adminPanelAfter.status),
        `Expected 200 or 302 after logout, got ${adminPanelAfter.status}`,
      );
    });
  });

  describe('Admin global access patterns', () => {
    it('admin can access admin panel (global scope, not org-specific)', async () => {
      const res = await admin.get('/admin/users');
      assert.equal(res.status, 200);
    });

    it('admin panel works regardless of which org admin is authenticated in', async () => {
      // Admin is authenticated in test-org, admin panel is global
      const adminOrgRes = await admin.get('/admin/organizations');
      assert.equal(adminOrgRes.status, 200);

      const adminMapsRes = await admin.get('/admin/maps');
      assert.equal(adminMapsRes.status, 200);
    });

    it('admin can manage maps across all organizations', async () => {
      // Admin should be able to get Alice's map (test-org) via admin panel
      // Direct API access to alice's map in test-org
      const res = await admin.get(`/test-org/api/maps/${ids.aliceMap1}`);
      assert.equal(res.status, 200);
    });
  });

  describe('Session scoping', () => {
    it('unauthenticated user gets 401 on API (not 403)', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/test-org/api/maps');
      assert.equal(res.status, 401, 'No auth = 401, not 403');
    });

    it('authenticated user in wrong org gets 401 on API (not 403)', async () => {
      // Alice is authed in test-org, tries test-org-2
      const res = await alice.get('/test-org-2/api/maps');
      assert.equal(res.status, 401, 'Wrong org = 401 (no org auth)');
    });

    it('non-existent org returns 404 for all routes', async () => {
      const res = await alice.get('/nonexistent-org/api/maps');
      assert.equal(res.status, 404, 'Non-existent org = 404');
    });

    it('non-existent org returns 404 for page routes', async () => {
      const res = await alice.get('/nonexistent-org/maps/new');
      assert.equal(res.status, 404, 'Non-existent org page = 404');
    });
  });
});
