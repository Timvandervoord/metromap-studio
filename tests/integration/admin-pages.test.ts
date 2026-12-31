/**
 * Integration tests for admin panel page routes.
 * Tests GET pages, POST create/update org, and access control.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, loginAsAdmin, getCsrfToken } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Admin Panel Pages (/admin)', () => {
  let admin: TestClient;
  let alice: TestClient;
  let adminCsrf: string;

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

  describe('GET /admin — Redirect', () => {
    it('redirects to /admin/users', async () => {
      const res = await admin.get('/admin');
      assert.equal(res.status, 302);
      assert.ok(res.headers.get('location')?.includes('/admin/users'));
    });
  });

  describe('GET /admin/organizations/new', () => {
    it('has a slug pattern that browsers accept (they compile it with the v flag)', async () => {
      const html = await (await admin.get('/admin/organizations/new')).text();
      const pattern = new RegExp(`^(?:${html.match(/id="slug"[^>]*pattern="([^"]+)"/)![1]})$`, 'v');
      assert.ok(pattern.test('my-school'));
      assert.ok(!pattern.test('My school') && !pattern.test('school-'));
    });
  });

  describe('GET /admin/users', () => {
    it('renders users list for admin', async () => {
      const res = await admin.get('/admin/users');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('testuser-alice@example.com') || html.includes('Users') || html.includes('users'),
        'Should show user list');
    });

    it('returns 403 for regular user', async () => {
      const res = await alice.get('/admin/users');
      assert.equal(res.status, 403);
    });

    it('redirects unauthenticated user to login', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/admin/users');
      assert.equal(res.status, 302);
      assert.ok(res.headers.get('location')?.includes('/auth/login'));
    });
  });

  describe('GET /admin/organizations', () => {
    it('renders organizations list for admin', async () => {
      const res = await admin.get('/admin/organizations');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('test-org') || html.includes('Organization'),
        'Should show org list');
    });

    it('returns 403 for regular user', async () => {
      const res = await alice.get('/admin/organizations');
      assert.equal(res.status, 403);
    });
  });

  describe('GET /admin/organizations/new', () => {
    it('renders new org form for admin', async () => {
      const res = await admin.get('/admin/organizations/new');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('slug') || html.includes('name') || html.includes('form'),
        'Should render form');
    });
  });

  describe('GET /admin/organizations/:id/edit', () => {
    it('renders edit form for existing org', async () => {
      const res = await admin.get(`/admin/organizations/${ids.orgTest}/edit`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('test-org') || html.includes('Test Organization'),
        'Should show org data in form');
    });

    it('returns 404 for non-existent org', async () => {
      const res = await admin.get('/admin/organizations/nonexistent-uuid/edit');
      assert.equal(res.status, 404);
    });
  });

  describe('POST /admin/organizations — Create org (PRG)', () => {
    it('creates org and redirects', async () => {
      const csrfToken = await admin.fetchCsrfToken('/admin/organizations/new');

      const res = await admin.request('/admin/organizations', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `slug=test-page-create&name=Page+Created+Org&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 302);
      assert.ok(res.headers.get('location')?.includes('/admin/organizations'));

      // Verify it was created
      const org = await prisma.organization.findUnique({ where: { slug: 'test-page-create' } });
      assert.ok(org, 'Org should exist in DB');
      createdOrgIds.push(org!.id);
    });

    it('re-renders form on validation error (reserved slug)', async () => {
      const csrfToken = await admin.fetchCsrfToken('/admin/organizations/new');

      const res = await admin.request('/admin/organizations', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `slug=css&name=Reserved&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      // Could be 302 back with flash error or 200 with error inline
      assert.ok([200, 302, 400].includes(res.status),
        `Expected 200, 302, or 400, got ${res.status}`);
    });
  });

  describe('POST /admin/organizations/:id — Update org (PRG)', () => {
    it('updates org and redirects', async () => {
      const csrfToken = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgTest}/edit`);

      const res = await admin.request(`/admin/organizations/${ids.orgTest}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `name=Updated+Via+Page&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 302);

      // Restore
      const restoreCsrf = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgTest}/edit`);
      await admin.request(`/admin/organizations/${ids.orgTest}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `name=Test+Organization&config=%7B%7D&_csrf=${encodeURIComponent(restoreCsrf)}`,
      });
    });

    it('preserves existing config when the form omits the config field (bug B05)', async () => {
      const before = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgTest } });
      const marker = JSON.stringify({ b05Marker: true });
      await prisma.organization.update({ where: { id: ids.orgTest }, data: { config: marker } });

      try {
        const csrfToken = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgTest}/edit`);
        const res = await admin.request(`/admin/organizations/${ids.orgTest}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: `name=Test+Organization&_csrf=${encodeURIComponent(csrfToken)}`,
        });
        assert.equal(res.status, 302);

        const after = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgTest } });
        assert.equal(
          JSON.parse(after.config).b05Marker,
          true,
          'Config must survive a form POST without a config field',
        );
      } finally {
        await prisma.organization.update({ where: { id: ids.orgTest }, data: { config: before.config } });
      }
    });

    it('rejects malformed config JSON with a form error instead of a 500 (bug B05)', async () => {
      const before = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgTest } });

      const csrfToken = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgTest}/edit`);
      const res = await admin.request(`/admin/organizations/${ids.orgTest}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `name=Test+Organization&config=not-json&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.ok(res.status < 500, `Malformed config must not 500, got ${res.status}`);

      const after = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgTest } });
      assert.equal(after.config, before.config, 'Config must be unchanged after a rejected submit');
    });
  });

  describe('POST /admin/organizations — Create validation edge cases', () => {
    it('re-renders form when slug is missing', async () => {
      const csrfToken = await admin.fetchCsrfToken('/admin/organizations/new');

      const res = await admin.request('/admin/organizations', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `name=No+Slug+Org&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.ok([200, 302].includes(res.status),
        `Expected 200 or 302, got ${res.status}`);

      // Verify org was NOT created
      const org = await prisma.organization.findFirst({ where: { name: 'No Slug Org' } });
      assert.equal(org, null, 'Org should not be created without slug');
    });

    it('re-renders form when slug has invalid format (uppercase)', async () => {
      const csrfToken = await admin.fetchCsrfToken('/admin/organizations/new');

      const res = await admin.request('/admin/organizations', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `slug=UPPERCASE&name=Bad+Slug&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.ok([200, 302].includes(res.status),
        `Expected 200 or 302, got ${res.status}`);

      const org = await prisma.organization.findFirst({ where: { name: 'Bad Slug' } });
      assert.equal(org, null, 'Org with invalid slug should not be created');
    });

    it('re-renders form when name is missing', async () => {
      const csrfToken = await admin.fetchCsrfToken('/admin/organizations/new');

      const res = await admin.request('/admin/organizations', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `slug=no-name-org&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.ok([200, 302].includes(res.status),
        `Expected 200 or 302, got ${res.status}`);

      const org = await prisma.organization.findUnique({ where: { slug: 'no-name-org' } });
      assert.equal(org, null, 'Org should not be created without name');
    });

    it('rejects duplicate slug', async () => {
      const csrfToken = await admin.fetchCsrfToken('/admin/organizations/new');

      const res = await admin.request('/admin/organizations', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `slug=test-org&name=Duplicate+Slug&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      // Duplicate slug may cause 200 (re-render), 302 (redirect with flash), 409, or 500
      assert.ok([200, 302, 409, 500].includes(res.status),
        `Expected 200, 302, 409, or 500, got ${res.status}`);

      // Verify original org is untouched (name should not be 'Duplicate Slug')
      const org = await prisma.organization.findUnique({ where: { slug: 'test-org' } });
      assert.ok(org, 'Original org should still exist');
      assert.notEqual(org!.name, 'Duplicate Slug', 'Original org name should not be overwritten');
    });
  });

  describe('POST /admin/organizations/:id — Update validation edge cases', () => {
    it('returns 404 for non-existent org update', async () => {
      const csrfToken = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgTest}/edit`);

      const res = await admin.request('/admin/organizations/nonexistent-uuid', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `name=Ghost+Org&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.equal(res.status, 404);
    });

    it('re-renders form when name is empty on update', async () => {
      const csrfToken = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgTest}/edit`);

      const res = await admin.request(`/admin/organizations/${ids.orgTest}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `name=&config=%7B%7D&_csrf=${encodeURIComponent(csrfToken)}`,
      });
      assert.ok([200, 302].includes(res.status),
        `Expected 200 or 302, got ${res.status}`);

      // Verify the name was NOT changed to empty
      const org = await prisma.organization.findUnique({ where: { id: ids.orgTest } });
      assert.ok(org!.name.length > 0, 'Org name should not be set to empty string');
    });
  });

  describe('Admin form auth edge cases', () => {
    it('regular user cannot access new org form', async () => {
      const res = await alice.get('/admin/organizations/new');
      assert.equal(res.status, 403);
    });

    it('regular user cannot access edit org form', async () => {
      const res = await alice.get(`/admin/organizations/${ids.orgTest}/edit`);
      assert.equal(res.status, 403);
    });

    it('unauthenticated user is redirected from new org form', async () => {
      const anon = new TestClient(baseUrl);
      const res = await anon.get('/admin/organizations/new');
      assert.equal(res.status, 302);
      assert.ok(res.headers.get('location')?.includes('/auth/login'),
        'Should redirect to login');
    });
  });

  describe('GET /admin/maps', () => {
    it('renders maps list for admin', async () => {
      const res = await admin.get('/admin/maps');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('Alice Map') || html.includes('maps') || html.includes('Maps'),
        'Should show maps list');
    });

    it('returns 403 for regular user', async () => {
      const res = await alice.get('/admin/maps');
      assert.equal(res.status, 403);
    });
  });
});
