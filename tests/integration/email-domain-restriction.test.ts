/**
 * Integration tests for the optional per-organization email domain restriction
 * (audit finding 13).
 *
 * Organizations are open by default: anyone can log in and becomes a member.
 * An admin can list `allowedEmailDomains` in the org config; then only those
 * domains (and their subdomains) can log in — existing members and global
 * admins keep access, so turning it on never locks anybody out.
 *
 * The setting is applied through the real admin form, so the whole chain
 * (form → validation → cache invalidation → login check) is covered.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { loginAsAdmin } from '../helpers/auth.js';
import { TestClient } from '../helpers/client.js';
import { createOtpForUser, prisma, ids, TEST_OTP_CODE } from '../helpers/fixtures.js';

const ORG = 'test-restricted-org';
const DOMAIN = 'allowed-domain.test';

/** Request a login code through the API from a fresh anonymous browser. */
async function requestCode(email: string, orgSlug = ORG): Promise<Response> {
  const client = new TestClient(baseUrl);
  const csrfToken = await client.fetchCsrfToken(`/${orgSlug}/maps/new`);
  return client.postJson(`/${orgSlug}/api/auth/login`, { email }, { 'x-csrf-token': csrfToken });
}

/** Save the org's config through the admin edit form. */
async function saveOrgConfig(admin: TestClient, orgId: string, config: Record<string, unknown>): Promise<Response> {
  const csrfToken = await admin.fetchCsrfToken(`/admin/organizations/${orgId}/edit`);
  return admin.request(`/admin/organizations/${orgId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: 'Restricted Org', config: JSON.stringify(config), _csrf: csrfToken }).toString(),
  });
}

describe('Email domain restriction per organization', () => {
  let admin: TestClient;
  let orgId: string;

  before(async () => {
    await startServer();
    const org = await prisma.organization.create({ data: { slug: ORG, name: 'Restricted Org' } });
    orgId = org.id;
    admin = await loginAsAdmin(baseUrl);
  });

  after(async () => {
    await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } });
    await prisma.organization.delete({ where: { id: orgId } });
    await stopServer();
  });

  it('is open by default: any address can request a code', async () => {
    const res = await requestCode('testuser-anyone@example.com');
    assert.equal(res.status, 200);
  });

  describe('admin form validation', () => {
    it('rejects an invalid domain with a form error and keeps the config', async () => {
      const res = await saveOrgConfig(admin, orgId, { allowedEmailDomains: ['not a domain'] });
      assert.equal(res.status, 200, 'form is re-rendered, not redirected');
      assert.match(await res.text(), /Not a valid email domain: not a domain/);
      const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
      assert.equal(JSON.parse(org.config).allowedEmailDomains, undefined);
    });

    it('rejects a non-list value', async () => {
      const res = await saveOrgConfig(admin, orgId, { allowedEmailDomains: 'school.example' });
      assert.equal(res.status, 200);
      assert.match(await res.text(), /must be a list of domain names/);
    });

    it('saves a valid list', async () => {
      const res = await saveOrgConfig(admin, orgId, { allowedEmailDomains: [DOMAIN] });
      assert.equal(res.status, 302);
    });
  });

  describe('with allowedEmailDomains set', () => {
    it('refuses an address outside the domains, without creating a user', async () => {
      const email = 'testuser-outsider@example.com';
      const res = await requestCode(email);
      assert.equal(res.status, 403);
      const body = await res.json() as { error: string };
      assert.equal(body.error, `This organization only accepts email addresses from: ${DOMAIN}.`);
      assert.equal(await prisma.user.findUnique({ where: { email } }), null);
    });

    it('accepts an address in the domain', async () => {
      assert.equal((await requestCode(`testuser-insider@${DOMAIN}`)).status, 200);
    });

    it('accepts a subdomain', async () => {
      assert.equal((await requestCode(`testuser-student@students.${DOMAIN}`)).status, 200);
    });

    it('does not accept look-alike domains', async () => {
      assert.equal((await requestCode(`testuser-x@not${DOMAIN}`)).status, 403);
      assert.equal((await requestCode(`testuser-x@${DOMAIN}.evil.example`)).status, 403);
    });

    it('keeps access for existing members outside the domains', async () => {
      await prisma.organizationMember.create({ data: { userId: ids.alice, organizationId: orgId } });
      assert.equal((await requestCode('testuser-alice@example.com')).status, 200);
    });

    it('keeps access for global admins', async () => {
      assert.equal((await requestCode('testuser-admin@example.com')).status, 200);
    });

    it('refuses a code obtained at an open organization when entered here', async () => {
      // Bob is not a member here; codes are not bound to an organization
      const bob = await prisma.user.findUniqueOrThrow({ where: { email: 'testuser-bob@example.com' } });
      await createOtpForUser(bob.id);

      const client = new TestClient(baseUrl);
      const csrfToken = await client.fetchCsrfToken(`/${ORG}/maps/new`);
      const res = await client.postJson(
        `/${ORG}/api/auth/verify`,
        { email: bob.email, code: TEST_OTP_CODE },
        { 'x-csrf-token': csrfToken },
      );
      assert.equal(res.status, 403);
      const member = await prisma.organizationMember.findFirst({ where: { userId: bob.id, organizationId: orgId } });
      assert.equal(member, null, 'a refused login must not join the organization');

      const unused = await prisma.otpCode.count({ where: { userId: bob.id, used: false } });
      assert.equal(unused, 1, 'the refused attempt must not consume the code');
    });

    it('shows the same refusal in the page-based login form', async () => {
      const client = new TestClient(baseUrl);
      const csrfToken = await client.fetchCsrfToken(`/${ORG}/maps/new`);
      const res = await client.request(`/${ORG}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ email: 'testuser-outsider2@example.com', _csrf: csrfToken }).toString(),
      });
      assert.equal(res.status, 200);
      assert.match(await res.text(), /only accepts email addresses from: allowed-domain\.test/);
    });

    it('does not affect other organizations', async () => {
      assert.equal((await requestCode('testuser-outsider3@example.com', 'test-org')).status, 200);
    });

    it('does not affect using the editor without logging in', async () => {
      const res = await new TestClient(baseUrl).get(`/${ORG}/maps/new`);
      assert.equal(res.status, 200);
    });
  });

  it('is open again after the field is cleared', async () => {
    assert.equal((await saveOrgConfig(admin, orgId, {})).status, 302);
    assert.equal((await requestCode('testuser-outsider4@example.com')).status, 200);
  });
});
