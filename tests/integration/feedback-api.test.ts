/**
 * Integration tests for the feedback feature.
 *
 * Covers the whole chain: the feature is off until an admin configures a
 * destination address on the DEFAULT organization, after which the button and
 * modal appear in the editor and `POST /:orgSlug/api/feedback` accepts
 * submissions from anonymous visitors, logged-in users, and other orgs.
 *
 * Nothing is actually mailed: `NODE_ENV=test` makes the shared mailer log
 * instead of connecting to SMTP, so these tests assert the API contract.
 *
 * Ordering matters — the org cache and the per-IP rate limiter are process
 * global, so the "not configured" cases run first and the rate limit last.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, loginAsAdmin } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';
import { MAX_FEEDBACK_ATTEMPTS } from '../../src/middleware/email-rate-limit.js';

/** The address configured on the default organization during these tests. */
const FEEDBACK_ADDRESS = 'feedback@example.com';

describe('Feedback API', () => {
  let admin: TestClient;

  before(async () => {
    await startServer();
    admin = await loginAsAdmin(baseUrl);
  });

  after(async () => {
    await restorePublicConfig('{}');
    await stopServer();
  });

  /**
   * Save a raw config JSON string on the default (`public`) organization
   * through the admin form, so the org cache is invalidated exactly like it
   * is in production. Returns the response for assertions.
   */
  async function savePublicConfig(config: string): Promise<Response> {
    const csrf = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgPublic}/edit`);
    return admin.request(`/admin/organizations/${ids.orgPublic}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `name=Public&config=${encodeURIComponent(config)}&_csrf=${encodeURIComponent(csrf)}`,
    });
  }

  /** Reset the default org config and make sure the cache follows. */
  async function restorePublicConfig(config: string): Promise<void> {
    const res = await savePublicConfig(config);
    assert.equal(res.status, 302, 'Restoring the default org config should redirect');
  }

  /** POST feedback as a fresh anonymous client. */
  async function postFeedback(
    body: Record<string, unknown>,
    orgSlug = 'public',
    client?: TestClient,
  ): Promise<Response> {
    const c = client ?? new TestClient(baseUrl);
    const csrf = await c.fetchCsrfToken(`/${orgSlug}/maps/new`);
    return c.postJson(`/${orgSlug}/api/feedback`, body, { 'x-csrf-token': csrf });
  }

  describe('When no feedback address is configured', () => {
    it('returns 503 for a valid submission', async () => {
      const res = await postFeedback({ message: 'Nothing configured yet' });
      assert.equal(res.status, 503);
      const body = await res.json() as { error: string };
      assert.match(body.error, /not available/i);
    });

    it('does not render the feedback button in the editor', async () => {
      const html = await (await new TestClient(baseUrl).get('/public/maps/new')).text();
      assert.ok(!html.includes('id="btn-feedback"'), 'Button must be hidden');
      assert.ok(!html.includes('id="feedbackModal"'), 'Modal must not be rendered');
      assert.ok(!html.includes('id="welcome-feedback"'), 'Welcome screen must not hint at it');
    });
  });

  describe('Admin configuration', () => {
    it('rejects a malformed address with a form error instead of saving it', async () => {
      const res = await savePublicConfig(JSON.stringify({ feedbackEmail: 'not-an-email' }));
      assert.ok(res.status < 500, `Must not 500, got ${res.status}`);
      assert.notEqual(res.status, 302, 'Invalid address must not be saved');

      const org = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgPublic } });
      assert.equal(JSON.parse(org.config).feedbackEmail, undefined);
    });

    it('rejects the setting on a non-default organization', async () => {
      const before = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgTest } });
      const csrf = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgTest}/edit`);
      const res = await admin.request(`/admin/organizations/${ids.orgTest}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `name=Test+Organization&config=${encodeURIComponent(
          JSON.stringify({ feedbackEmail: FEEDBACK_ADDRESS }),
        )}&_csrf=${encodeURIComponent(csrf)}`,
      });

      assert.notEqual(res.status, 302, 'Saving must be refused');
      const html = await res.text();
      assert.match(html, /default organization/i);

      const after = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgTest } });
      assert.equal(after.config, before.config, 'Config must be unchanged');
    });

    it('only shows the feedback field on the default organization form', async () => {
      const defaultForm = await (await admin.get(`/admin/organizations/${ids.orgPublic}/edit`)).text();
      const otherForm = await (await admin.get(`/admin/organizations/${ids.orgTest}/edit`)).text();
      assert.ok(defaultForm.includes('id="cfg_feedbackEmail"'), 'Default org must show the field');
      assert.ok(!otherForm.includes('id="cfg_feedbackEmail"'), 'Other orgs must not show it');
    });

    it('saves a valid address on the default organization', async () => {
      const res = await savePublicConfig(JSON.stringify({
        feedbackEmail: FEEDBACK_ADDRESS,
        marker: 'keep-me',
      }));
      assert.equal(res.status, 302);

      const org = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgPublic } });
      assert.equal(JSON.parse(org.config).feedbackEmail, FEEDBACK_ADDRESS);
    });

    it('keeps other config keys when the form omits the config field', async () => {
      const csrf = await admin.fetchCsrfToken(`/admin/organizations/${ids.orgPublic}/edit`);
      const res = await admin.request(`/admin/organizations/${ids.orgPublic}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `name=Public&_csrf=${encodeURIComponent(csrf)}`,
      });
      assert.equal(res.status, 302);

      const org = await prisma.organization.findUniqueOrThrow({ where: { id: ids.orgPublic } });
      const config = JSON.parse(org.config);
      assert.equal(config.feedbackEmail, FEEDBACK_ADDRESS);
      assert.equal(config.marker, 'keep-me');
    });
  });

  describe('Editor rendering once configured', () => {
    it('renders the button and modal on a new map', async () => {
      const html = await (await new TestClient(baseUrl).get('/public/maps/new')).text();
      assert.ok(html.includes('id="btn-feedback"'), 'Button must be rendered');
      assert.ok(html.includes('id="feedbackModal"'), 'Modal must be rendered');
    });

    it('shows the quiet hint in the welcome screen', async () => {
      const html = await (await new TestClient(baseUrl).get('/public/maps/new')).text();
      assert.ok(html.includes('id="welcome-feedback"'), 'Welcome screen must offer the option');
      assert.ok(html.includes('i18n_welcome_feedback'), 'Hint text must be translatable');
    });

    it('renders them for another organization too', async () => {
      const html = await (await new TestClient(baseUrl).get('/test-org/maps/new')).text();
      assert.ok(html.includes('id="btn-feedback"'));
    });

    it('renders neither on the read-only shared map view', async () => {
      const map = await prisma.mapProject.findUniqueOrThrow({ where: { id: ids.aliceSharedMap } });
      const html = await (await new TestClient(baseUrl).get(`/shared/${map.shareCode}`)).text();
      assert.ok(!html.includes('id="btn-feedback"'), 'Read-only view stays view-only');
      assert.ok(!html.includes('id="feedbackModal"'));
    });

    it('renders them on the "edit a copy" view', async () => {
      const map = await prisma.mapProject.findUniqueOrThrow({ where: { id: ids.aliceSharedMap } });
      const html = await (await new TestClient(baseUrl).get(`/shared/${map.shareCode}/copy`)).text();
      assert.ok(html.includes('id="btn-feedback"'), 'The copy renders in normal edit mode');
    });
  });

  describe('Validation', () => {
    it('rejects an empty message', async () => {
      const res = await postFeedback({ message: '   ' });
      assert.equal(res.status, 400);
    });

    it('rejects a missing message', async () => {
      const res = await postFeedback({});
      assert.equal(res.status, 400);
    });

    it('rejects a malformed reply address', async () => {
      const res = await postFeedback({ message: 'Hello', email: 'not-an-email' });
      assert.equal(res.status, 400);
    });

    it('rejects a message over the size limit', async () => {
      const res = await postFeedback({ message: 'a'.repeat(5001) });
      assert.equal(res.status, 400);
    });

    it('requires a CSRF token', async () => {
      const c = new TestClient(baseUrl);
      await c.get('/public/maps/new');
      const res = await c.postJson('/public/api/feedback', { message: 'No token' });
      assert.equal(res.status, 403);
    });
  });

  describe('Submitting', () => {
    it('accepts an anonymous submission with only a message', async () => {
      const res = await postFeedback({ message: 'De lijn verdwijnt na opslaan' });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { success: true });
    });

    it('accepts an anonymous submission with a reply address', async () => {
      const res = await postFeedback({
        message: 'Graag een undo-knop',
        email: 'visitor@example.com',
      });
      assert.equal(res.status, 200);
    });

    it('accepts a submission from a logged-in user', async () => {
      const alice = await loginAsAlice(baseUrl);
      const res = await postFeedback({ message: 'Idee: kleuren per lijn' }, 'test-org', alice);
      assert.equal(res.status, 200);
    });

    it('accepts a submission from a non-default organization', async () => {
      // Proves the destination is read from the default org, not the current one
      const res = await postFeedback({ message: 'Vanuit een andere org' }, 'test-org-2');
      assert.equal(res.status, 200);
    });
  });

  // LAST: the limiter is keyed by the single test-client IP and shared with
  // every submission above, so anything after this would be blocked.
  describe('Rate limiting', () => {
    it('blocks further submissions with 429 once the budget runs out', async () => {
      let blocked: Response | null = null;

      for (let i = 0; i <= MAX_FEEDBACK_ATTEMPTS && !blocked; i++) {
        const res = await postFeedback({ message: `Spam attempt ${i}` });
        if (res.status === 429) blocked = res;
        else assert.equal(res.status, 200, `Unexpected status on attempt ${i + 1}`);
      }

      assert.ok(blocked, `A 429 should be reached within ${MAX_FEEDBACK_ATTEMPTS + 1} submissions`);
      const body = await blocked.json() as { error: string };
      assert.match(body.error, /\d+ seconds/, `Error should include retry time: ${body.error}`);
    });
  });
});
