/**
 * @fileoverview The rate limiters accept proxy headers while `trust proxy` is unset (bug B07): local testing behind a
 * tunnel sends them, and the limiter answered 500.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';

describe('proxy headers without trust proxy (bug B07)', () => {
  before(startServer);
  after(stopServer);

  for (const [name, value] of [['X-Forwarded-For', '203.0.113.7'], ['Forwarded', 'for=203.0.113.7']] as const) {
    it(`${name} does not break a rate-limited route`, async () => {
      const api = await fetch(`${baseUrl}/test-org/api/welcome`, { headers: { [name]: value } });
      assert.equal(api.status, 200);
      const shared = await fetch(`${baseUrl}/shared/${'0'.repeat(32)}`, { headers: { [name]: value } });
      assert.equal(shared.status, 404);
    });
  }
});
