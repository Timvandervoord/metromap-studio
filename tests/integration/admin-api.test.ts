/**
 * Integration tests for the Admin API.
 * Tests organization management, user management, and map management
 * restricted to super admin users.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, loginAsAdmin, getCsrfToken } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Admin API', () => {
  let admin: TestClient;
  let alice: TestClient;
  let adminCsrf: string;

  /** Track orgs/users/maps created during tests for cleanup. */
  const createdOrgIds: string[] = [];

  before(async () => {
    await startServer();
    admin = await loginAsAdmin(baseUrl);
    alice = await loginAsAlice(baseUrl);
    adminCsrf = await getCsrfToken(admin, 'test-org');
  });

  after(async () => {
    for (const id of createdOrgIds) {
      await prisma.organization.delete({ where: { id } }).catch(() => {});
    }
    await stopServer();
  });

  describe('GET /api/organizations — List organizations', () => {
    it('admin can list all organizations', async () => {
      const res = await admin.get('/api/organizations');
      assert.equal(res.status, 200);
      const orgs = await res.json() as Array<{ slug: string }>;
      assert.ok(Array.isArray(orgs));
      assert.ok(orgs.length >= 3, 'Should have at least 3 orgs (public, test-org, test-org-2)');
    });

    it('regular user gets 403', async () => {
      const res = await alice.get('/api/organizations');
      assert.equal(res.status, 403);
    });
  });

  describe('POST /api/organizations — Create organization', () => {
    it('admin can create an organization', async () => {
      const res = await admin.postJson(
        '/api/organizations',
        { slug: 'test-new-org', name: 'Test New Org' },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 201);
      const org = await res.json() as { id: string; slug: string; name: string };
      assert.equal(org.slug, 'test-new-org');
      assert.equal(org.name, 'Test New Org');
      createdOrgIds.push(org.id);
    });

    it('rejects reserved slugs', async () => {
      const res = await admin.postJson(
        '/api/organizations',
        { slug: 'css', name: 'Reserved Slug' },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 400);
      const body = await res.json() as { error: string };
      assert.ok(body.error.includes('reserved'));
    });

    it('rejects invalid slug format', async () => {
      const res = await admin.postJson(
        '/api/organizations',
        { slug: 'INVALID SLUG!', name: 'Bad Slug' },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects slug that is too short', async () => {
      const res = await admin.postJson(
        '/api/organizations',
        { slug: 'a', name: 'Short Slug' },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects missing name', async () => {
      const res = await admin.postJson(
        '/api/organizations',
        { slug: 'valid-slug' },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('regular user gets 403', async () => {
      const aliceCsrf = await getCsrfToken(alice, 'test-org');
      const res = await alice.postJson(
        '/api/organizations',
        { slug: 'alice-org', name: 'Alice Org' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 403);
    });
  });

  describe('PUT /api/organizations/:id — Update organization', () => {
    it('admin can update organization name', async () => {
      const res = await admin.putJson(
        `/api/organizations/${ids.orgTest}`,
        { name: 'Updated Test Organization' },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 200);
      const org = await res.json() as { name: string };
      assert.equal(org.name, 'Updated Test Organization');

      // Restore original name
      await admin.putJson(
        `/api/organizations/${ids.orgTest}`,
        { name: 'Test Organization' },
        { 'x-csrf-token': adminCsrf },
      );
    });

    it('admin can update organization config', async () => {
      const config = JSON.stringify({ maxMapsPerUser: 10 });
      const res = await admin.putJson(
        `/api/organizations/${ids.orgTest}`,
        { config },
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 200);

      // Restore
      await admin.putJson(
        `/api/organizations/${ids.orgTest}`,
        { config: '{}' },
        { 'x-csrf-token': adminCsrf },
      );
    });

    it('regular user gets 403', async () => {
      const aliceCsrf = await getCsrfToken(alice, 'test-org');
      const res = await alice.putJson(
        `/api/organizations/${ids.orgTest}`,
        { name: 'Hacked' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 403);
    });
  });

  describe('DELETE /api/organizations/:id — Delete organization', () => {
    it('admin can delete an organization', async () => {
      // Create one to delete
      const createRes = await admin.postJson(
        '/api/organizations',
        { slug: 'to-delete-org', name: 'To Delete' },
        { 'x-csrf-token': adminCsrf },
      );
      const { id } = await createRes.json() as { id: string };

      const res = await admin.delete(
        `/api/organizations/${id}`,
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 204);
    });

    it('regular user gets 403', async () => {
      const aliceCsrf = await getCsrfToken(alice, 'test-org');
      const res = await alice.delete(
        `/api/organizations/${ids.orgTest}`,
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 403);
    });
  });

  describe('DELETE /admin/api/users/:id — Delete user', () => {
    it('admin can delete a user', async () => {
      // Create a temporary user to delete
      const tempUser = await prisma.user.create({
        data: { email: 'testuser-temp-delete@example.com' },
      });

      const res = await admin.delete(
        `/admin/api/users/${tempUser.id}`,
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 204);

      // Verify user is gone
      const found = await prisma.user.findUnique({ where: { id: tempUser.id } });
      assert.equal(found, null);
    });

    it('admin cannot delete themselves', async () => {
      const res = await admin.delete(
        `/admin/api/users/${ids.admin}`,
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 400);
      const body = await res.json() as { error: string };
      assert.ok(body.error.includes('own account'));
    });

    it('regular user gets 403', async () => {
      const aliceCsrf = await getCsrfToken(alice, 'test-org');
      const res = await alice.delete(
        `/admin/api/users/${ids.bob}`,
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 403);
    });
  });

  describe('DELETE /admin/api/maps/:id — Delete map', () => {
    it('admin can delete any map', async () => {
      // Create a temp map to delete
      const tempMap = await prisma.mapProject.create({
        data: {
          title: 'Temp Map to Delete',
          content: '{"temp":true}',
          ownerId: ids.alice,
          organizationId: ids.orgTest,
        },
      });

      const res = await admin.delete(
        `/admin/api/maps/${tempMap.id}`,
        { 'x-csrf-token': adminCsrf },
      );
      assert.equal(res.status, 204);

      // Verify map is gone
      const found = await prisma.mapProject.findUnique({ where: { id: tempMap.id } });
      assert.equal(found, null);
    });

    it('regular user gets 403', async () => {
      const aliceCsrf = await getCsrfToken(alice, 'test-org');
      const res = await alice.delete(
        `/admin/api/maps/${ids.aliceMap1}`,
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 403);
    });
  });
});
