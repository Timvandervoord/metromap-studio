/**
 * Integration tests for rate limiting on shared networks.
 *
 * Schools and companies put everyone behind one public IP (NAT). Logging in is
 * optional, so a classroom of 20-30 anonymous visitors on that single IP must
 * be able to use the editor and open a shared link at the same time.
 *
 * Every test client here comes from 127.0.0.1, i.e. one shared IP. Ordering
 * matters: the last test deliberately exhausts the anonymous budget of that IP.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice } from '../helpers/auth.js';
import { ANON_API_LIMIT_PER_IP } from '../../src/middleware/rate-limits.js';

const CLASS_SIZE = 30;
const SHARE_CODE = 'abc123def456abc123def456abc12345';

describe('Rate limiting on a shared network (one IP)', () => {
  before(async () => {
    await startServer();
  });

  after(async () => {
    await stopServer();
  });

  it('a class of anonymous visitors can open the editor and reload it a few times', async () => {
    for (let student = 0; student < CLASS_SIZE; student++) {
      const client = new TestClient(baseUrl);
      for (let reload = 0; reload < 4; reload++) {
        const page = await client.get('/public/maps/new');
        assert.equal(page.status, 200, `student ${student}: editor page`);
        await page.text();

        const welcome = await client.get('/public/api/welcome');
        assert.equal(welcome.status, 200, `student ${student}, reload ${reload}: welcome API`);
        await welcome.json();
      }
    }
  });

  it('a class of anonymous visitors can all open the same shared link', async () => {
    for (let student = 0; student < CLASS_SIZE; student++) {
      const client = new TestClient(baseUrl);
      for (const path of [`/shared/${SHARE_CODE}`, `/shared/${SHARE_CODE}/thumbnail.png`,
        `/shared/${SHARE_CODE}`, `/shared/${SHARE_CODE}/copy`]) {
        const res = await client.get(path);
        assert.notEqual(res.status, 429, `student ${student}: ${path} was rate limited`);
        await res.arrayBuffer();
      }
    }
  });

  // LAST: exhausts the anonymous API budget of the shared IP.
  it('logged-in users are counted per account, not against the shared IP', async () => {
    const alice = await loginAsAlice(baseUrl);

    const anonymous = new TestClient(baseUrl);
    let blocked = false;
    for (let i = 0; i <= ANON_API_LIMIT_PER_IP && !blocked; i++) {
      const res = await anonymous.get('/public/api/welcome');
      await res.arrayBuffer();
      blocked = res.status === 429;
    }
    assert.ok(blocked, 'anonymous traffic from one IP must still be limited');

    const res = await alice.get('/test-org/api/maps');
    assert.equal(res.status, 200, 'a logged-in user on the same IP must not be blocked');
  });
});
