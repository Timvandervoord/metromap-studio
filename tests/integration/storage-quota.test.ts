/**
 * Integration tests for the per-user storage quota (audit finding 10).
 *
 * A map may hold up to 25 MB and a user up to 250 maps, so without a quota
 * one free account could fill the disk. The quota (default 3 GB, org-overridable
 * via `storageQuotaMB`) counts content + thumbnail of all of a user's maps.
 *
 * Only saves that GROW storage are refused: a user over quota (e.g. after the
 * quota was lowered) can always rename, shrink or delete.
 *
 * This file uses its own organization with a 1 MB quota.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { loginAs, getCsrfToken } from '../helpers/auth.js';
import { TestClient } from '../helpers/client.js';
import { prisma, ids } from '../helpers/fixtures.js';
import { DEFAULT_STORAGE_QUOTA_MB } from '../../src/modules/map/map.api.routes.js';

const ORG = 'test-quota-org';
const MB = 1024 * 1024;

/** A valid map JSON body of roughly `bytes` bytes. */
function mapContent(bytes: number): string {
  return JSON.stringify({ blob: 'x'.repeat(bytes - 11) });
}

describe('Per-user storage quota', () => {
  let alice: TestClient;
  let csrf: string;
  let orgId: string;

  before(async () => {
    await startServer();
    const org = await prisma.organization.create({
      data: { slug: ORG, name: 'Quota Org', config: JSON.stringify({ storageQuotaMB: 1 }) },
    });
    orgId = org.id;
    alice = await loginAs('testuser-alice@example.com', ORG, baseUrl);
    csrf = await getCsrfToken(alice, ORG);
  });

  after(async () => {
    await prisma.mapProject.deleteMany({ where: { organizationId: orgId } });
    await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } });
    await prisma.organization.delete({ where: { id: orgId } });
    await stopServer();
  });

  it('defaults to 3 GB', () => {
    assert.equal(DEFAULT_STORAGE_QUOTA_MB, 3072);
  });

  it('accepts maps until the quota is reached, then refuses new ones', async () => {
    const first = await alice.postJson(`/${ORG}/api/maps`, { title: 'A', content: mapContent(0.6 * MB) }, { 'x-csrf-token': csrf });
    assert.equal(first.status, 201);

    const second = await alice.postJson(`/${ORG}/api/maps`, { title: 'B', content: mapContent(0.6 * MB) }, { 'x-csrf-token': csrf });
    assert.equal(second.status, 403);
    const body = await second.json() as { error: string };
    assert.match(body.error, /Storage quota reached \(1 MB\)/);

    const small = await alice.postJson(`/${ORG}/api/maps`, { title: 'C', content: mapContent(0.1 * MB) }, { 'x-csrf-token': csrf });
    assert.equal(small.status, 201, 'a map that still fits is accepted');
  });

  it('counts maps in other organizations too (the quota is per user)', async () => {
    // Alice's seeded maps live in test-org; a big one there leaves no room here
    const big = await prisma.mapProject.create({
      data: { title: 'Elsewhere', content: mapContent(0.4 * MB), ownerId: ids.alice, organizationId: ids.orgTest },
    });
    try {
      const res = await alice.postJson(`/${ORG}/api/maps`, { title: 'D', content: mapContent(0.2 * MB) }, { 'x-csrf-token': csrf });
      assert.equal(res.status, 403);
    } finally {
      await prisma.mapProject.delete({ where: { id: big.id } });
    }
  });

  describe('a user already over quota', () => {
    let bigId: string;

    before(async () => {
      await prisma.mapProject.deleteMany({ where: { organizationId: orgId } });
      // Inserted directly: as if the quota was lowered after the map was saved
      const big = await prisma.mapProject.create({
        data: { title: 'Big', content: mapContent(1.2 * MB), ownerId: ids.alice, organizationId: orgId },
      });
      bigId = big.id;
    });

    it('cannot add a new map', async () => {
      const res = await alice.postJson(`/${ORG}/api/maps`, { title: 'E', content: mapContent(1000) }, { 'x-csrf-token': csrf });
      assert.equal(res.status, 403);
    });

    it('can still rename a map', async () => {
      const res = await alice.putJson(`/${ORG}/api/maps/${bigId}`, { title: 'Renamed' }, { 'x-csrf-token': csrf });
      assert.equal(res.status, 200);
    });

    it('can still save the same map at the same size', async () => {
      const res = await alice.putJson(`/${ORG}/api/maps/${bigId}`, { content: mapContent(1.2 * MB) }, { 'x-csrf-token': csrf });
      assert.equal(res.status, 200);
    });

    it('can save a smaller version', async () => {
      const res = await alice.putJson(`/${ORG}/api/maps/${bigId}`, { content: mapContent(1.1 * MB) }, { 'x-csrf-token': csrf });
      assert.equal(res.status, 200);
    });

    it('cannot make it bigger', async () => {
      const res = await alice.putJson(`/${ORG}/api/maps/${bigId}`, { content: mapContent(1.15 * MB) }, { 'x-csrf-token': csrf });
      assert.equal(res.status, 403);
      const stored = await prisma.mapProject.findUniqueOrThrow({ where: { id: bigId } });
      assert.equal(stored.content.length, mapContent(1.1 * MB).length, 'refused save leaves the map unchanged');
    });

    it('gets room back after deleting', async () => {
      const del = await alice.delete(`/${ORG}/api/maps/${bigId}`, { 'x-csrf-token': csrf });
      assert.equal(del.status, 204);
      const res = await alice.postJson(`/${ORG}/api/maps`, { title: 'F', content: mapContent(0.5 * MB) }, { 'x-csrf-token': csrf });
      assert.equal(res.status, 201);
    });
  });
});
