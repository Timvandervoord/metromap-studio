/**
 * Integration tests for the Welcome API endpoint.
 * Tests release note retrieval and recent maps for both anonymous and authenticated users.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice } from '../helpers/auth.js';
import { prisma } from '../helpers/fixtures.js';

describe('Welcome API', () => {
  let anonymous: TestClient;
  let alice: TestClient;

  /** Prefix to scope release notes created in this test file */
  const VERSION_PREFIX = 'welcome-test-';

  before(async () => {
    await startServer();
    anonymous = new TestClient(baseUrl);
    alice = await loginAsAlice(baseUrl);
    await prisma.releaseNote.deleteMany({ where: { version: { startsWith: VERSION_PREFIX } } });
  });

  after(async () => {
    await prisma.releaseNote.deleteMany({ where: { version: { startsWith: VERSION_PREFIX } } });
    await stopServer();
  });

  describe('GET /:orgSlug/api/welcome', () => {
    it('returns null releaseNote when no release notes exist', async () => {
      const res = await anonymous.get('/test-org/api/welcome');
      assert.equal(res.status, 200);
      const data = await res.json() as { releaseNote: unknown; recentMaps: unknown[] };
      assert.equal(data.releaseNote, null);
      assert.deepEqual(data.recentMaps, []);
    });

    it('returns the latest release note', async () => {
      await prisma.releaseNote.create({
        data: {
          version: `${VERSION_PREFIX}1.0.0`,
          date: new Date('2026-01-01'),
          items: JSON.stringify([{ type: 'new', text: 'Old feature' }]),
        },
      });
      await prisma.releaseNote.create({
        data: {
          version: `${VERSION_PREFIX}2.0.0`,
          date: new Date('2026-03-28'),
          items: JSON.stringify([{ type: 'new', text: 'New feature' }]),
        },
      });

      const res = await anonymous.get('/test-org/api/welcome');
      assert.equal(res.status, 200);
      const data = await res.json() as { releaseNote: { version: string; items: string } };
      assert.equal(data.releaseNote.version, `${VERSION_PREFIX}2.0.0`);
      const items = JSON.parse(data.releaseNote.items);
      assert.equal(items[0].text, 'New feature');
    });

    it('anonymous user gets empty recentMaps', async () => {
      const res = await anonymous.get('/test-org/api/welcome');
      assert.equal(res.status, 200);
      const data = await res.json() as { recentMaps: unknown[] };
      assert.deepEqual(data.recentMaps, []);
    });

    it('authenticated user gets their recent maps (max 3)', async () => {
      const res = await alice.get('/test-org/api/welcome');
      assert.equal(res.status, 200);
      const data = await res.json() as { recentMaps: Array<{ id: string; title: string }> };
      assert.ok(Array.isArray(data.recentMaps));
      assert.ok(data.recentMaps.length <= 3, 'Should return max 3 maps');
      // Alice has maps in test-org (seeded in fixtures)
      assert.ok(data.recentMaps.length > 0, 'Alice should have at least 1 map');
    });

    it('recent maps are sorted by updatedAt desc', async () => {
      const res = await alice.get('/test-org/api/welcome');
      assert.equal(res.status, 200);
      const data = await res.json() as { recentMaps: Array<{ updatedAt: string }> };
      if (data.recentMaps.length >= 2) {
        const dates = data.recentMaps.map(m => new Date(m.updatedAt).getTime());
        assert.ok(dates[0] >= dates[1], 'Maps should be sorted by updatedAt desc');
      }
    });
  });
});
