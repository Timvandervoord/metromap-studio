/**
 * Integration tests for logging in to several organizations in ONE browser.
 *
 * Login regenerates the session (session-fixation defence). That used to start
 * from an empty session, so logging in at org B silently logged the same person
 * out of org A — an editor still open for A could no longer save (audit finding 8).
 * The existing "two orgs simultaneously" test used two separate clients and so
 * never noticed.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { loginAs } from '../helpers/auth.js';
import { TestClient } from '../helpers/client.js';
import { createOtpForUser, prisma, TEST_OTP_CODE } from '../helpers/fixtures.js';

const ALICE = 'testuser-alice@example.com';
const BOB = 'testuser-bob@example.com';

/** Log an existing client in to another org (same cookie jar = same browser). */
async function loginWithClient(client: TestClient, email: string, orgSlug: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  await createOtpForUser(user.id);
  const csrfToken = await client.fetchCsrfToken(`/${orgSlug}/maps/new`);
  const res = await client.postJson(
    `/${orgSlug}/api/auth/verify`,
    { email, code: TEST_OTP_CODE },
    { 'x-csrf-token': csrfToken },
  );
  assert.equal(res.status, 200, `login ${email} at /${orgSlug}: ${await res.text()}`);
}

describe('Logging in to several organizations in one browser', () => {
  before(async () => {
    await startServer();
  });

  after(async () => {
    await stopServer();
  });

  it('keeps the login for org A after the same user logs in at org B', async () => {
    const browser = await loginAs(ALICE, 'test-org', baseUrl);
    assert.equal((await browser.get('/test-org/api/maps')).status, 200, 'logged in at A');

    await loginWithClient(browser, ALICE, 'test-org-2');

    assert.equal((await browser.get('/test-org-2/api/maps')).status, 200, 'logged in at B');
    assert.equal((await browser.get('/test-org/api/maps')).status, 200, 'still logged in at A');
  });

  it('still rotates the session id on the second login (session fixation)', async () => {
    const browser = await loginAs(ALICE, 'test-org', baseUrl);
    const before = browser.getCookie('connect.sid');

    await loginWithClient(browser, ALICE, 'test-org-2');

    assert.ok(before, 'had a session cookie');
    assert.notEqual(browser.getCookie('connect.sid'), before, 'session id must change on login');
  });

  it('drops the previous login when a DIFFERENT person logs in on the same browser', async () => {
    const browser = await loginAs(ALICE, 'test-org', baseUrl);

    await loginWithClient(browser, BOB, 'test-org-2');

    assert.equal((await browser.get('/test-org-2/api/maps')).status, 200, 'Bob is logged in');
    assert.equal(
      (await browser.get('/test-org/api/maps')).status,
      401,
      "Alice's login must not survive someone else logging in",
    );
  });
});
