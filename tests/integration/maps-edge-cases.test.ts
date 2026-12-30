/**
 * Integration tests for map API edge cases.
 * Tests partial updates, content edge cases, response format,
 * map list ordering, and share code format.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, loginAsAdmin, getCsrfToken } from '../helpers/auth.js';
import { ids, prisma } from '../helpers/fixtures.js';

describe('Maps API — Edge Cases', () => {
  let alice: TestClient;
  let admin: TestClient;
  let aliceCsrf: string;
  let adminCsrf: string;

  /** Track maps created during tests for cleanup. */
  const createdMapIds: string[] = [];

  before(async () => {
    await startServer();
    alice = await loginAsAlice(baseUrl);
    admin = await loginAsAdmin(baseUrl);
    aliceCsrf = await getCsrfToken(alice, 'test-org');
    adminCsrf = await getCsrfToken(admin, 'test-org');
  });

  after(async () => {
    for (const id of createdMapIds) {
      await prisma.mapProject.delete({ where: { id } }).catch(() => {});
    }
    await stopServer();
  });

  describe('Partial update field preservation', () => {
    it('updating title preserves description', async () => {
      // Create a map with known title and description
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Original Title', description: 'Original Description', content: '{"test":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      // Update only the title
      const updateRes = await alice.putJson(
        `/test-org/api/maps/${id}`,
        { title: 'New Title' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(updateRes.status, 200);
      const updated = await updateRes.json() as { title: string; description: string };
      assert.equal(updated.title, 'New Title');
      assert.equal(updated.description, 'Original Description', 'Description should be preserved');
    });

    it('updating description preserves title and content', async () => {
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Keep This Title', content: '{"keep":"this"}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      const updateRes = await alice.putJson(
        `/test-org/api/maps/${id}`,
        { description: 'New Description' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(updateRes.status, 200);
      const updated = await updateRes.json() as { title: string; content: string; description: string };
      assert.equal(updated.title, 'Keep This Title', 'Title should be preserved');
      assert.equal(updated.content, '{"keep":"this"}', 'Content should be preserved');
      assert.equal(updated.description, 'New Description');
    });

    it('updating thumbnail preserves all other fields', async () => {
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Thumb Map', description: 'Desc', content: '{"thumb":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      const thumbnail = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
      const updateRes = await alice.putJson(
        `/test-org/api/maps/${id}`,
        { thumbnail },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(updateRes.status, 200);
      const updated = await updateRes.json() as { title: string; description: string; thumbnail: string };
      assert.equal(updated.title, 'Thumb Map', 'Title should be preserved');
      assert.equal(updated.description, 'Desc', 'Description should be preserved');
      assert.equal(updated.thumbnail, thumbnail);
    });
  });

  describe('Content edge cases', () => {
    it('accepts empty JSON object as content', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Empty Content', content: '{}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; content: string };
      createdMapIds.push(map.id);
      assert.equal(map.content, '{}');
    });

    it('accepts deeply nested JSON object', async () => {
      const nested = JSON.stringify({ a: { b: { c: { d: { e: 'deep' } } } } });
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Nested', content: nested },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string };
      createdMapIds.push(map.id);
    });

    it('rejects null as content', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Null Content', content: 'null' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects string as content', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'String Content', content: '"just a string"' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects number as content', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Number Content', content: '42' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects boolean as content', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Bool Content', content: 'true' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });
  });

  describe('Response format', () => {
    it('created map includes all expected fields', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Full Map', description: 'Full', content: '{"full":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as Record<string, unknown>;
      createdMapIds.push(map.id as string);

      assert.ok(map.id, 'Should have id');
      assert.equal(map.title, 'Full Map');
      assert.equal(map.description, 'Full');
      assert.equal(map.content, '{"full":true}');
      assert.equal(map.isPublic, false);
      assert.equal(map.shareCode, null);
      assert.ok(map.createdAt, 'Should have createdAt');
      assert.ok(map.updatedAt, 'Should have updatedAt');
      assert.ok(map.ownerId, 'Should have ownerId');
      assert.ok(map.organizationId, 'Should have organizationId');
    });

    it('map list items include timestamps but exclude content', async () => {
      const res = await alice.get('/test-org/api/maps');
      assert.equal(res.status, 200);
      const maps = await res.json() as Array<Record<string, unknown>>;
      assert.ok(maps.length > 0, 'Should have at least one map');

      const map = maps[0];
      assert.ok(map.id, 'List item should have id');
      assert.ok(map.title !== undefined, 'List item should have title');
      assert.ok(map.createdAt, 'List item should have createdAt');
      assert.ok(map.updatedAt, 'List item should have updatedAt');
      assert.equal(map.content, undefined, 'List item should NOT include content');
    });

    it('error responses are JSON with error field', async () => {
      // Test various error types return consistent format
      const missingContent = await alice.postJson(
        '/test-org/api/maps',
        { title: 'No Content' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(missingContent.status, 400);
      const body = await missingContent.json() as { error: string };
      assert.ok(typeof body.error === 'string', 'Error response should have string error field');
    });

    it('404 responses are JSON with error field', async () => {
      const res = await alice.get('/test-org/api/maps/nonexistent-uuid');
      assert.equal(res.status, 404);
      const body = await res.json() as { error: string };
      assert.ok(typeof body.error === 'string', '404 should have JSON error body');
    });
  });

  describe('Map list ordering', () => {
    it('maps are returned ordered by updatedAt descending (most recent first)', async () => {
      const res = await alice.get('/test-org/api/maps');
      assert.equal(res.status, 200);
      const maps = await res.json() as Array<{ updatedAt: string }>;

      if (maps.length >= 2) {
        for (let i = 0; i < maps.length - 1; i++) {
          const a = new Date(maps[i].updatedAt).getTime();
          const b = new Date(maps[i + 1].updatedAt).getTime();
          assert.ok(a >= b, `Map[${i}] should be newer than or equal to Map[${i + 1}]`);
        }
      }
    });
  });

  describe('Share code format', () => {
    it('share code is 32 hex characters (128-bit)', async () => {
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Share Format Test', content: '{"shareformat":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      const shareRes = await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(shareRes.status, 200);
      const { shareCode } = await shareRes.json() as { shareCode: string };

      assert.equal(shareCode.length, 32, 'Share code should be 32 characters');
      assert.ok(/^[0-9a-f]+$/.test(shareCode), 'Share code should be lowercase hex');
    });

    it('sharing makes map accessible via /shared/:code', async () => {
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Shared Map E2E', content: '{"e2e":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      const shareRes = await alice.postJson(
        `/test-org/api/maps/${id}/share`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      const { shareCode } = await shareRes.json() as { shareCode: string };

      // Verify the shared link works (anonymous access)
      const anon = new TestClient(baseUrl);
      const sharedRes = await anon.get(`/shared/${shareCode}`);
      assert.equal(sharedRes.status, 200, 'Shared map should be accessible without auth');
    });
  });

  describe('Map with special characters in title', () => {
    it('handles Unicode characters in title', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: '🚇 Métro de München — 地铁', content: '{"unicode":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; title: string };
      createdMapIds.push(map.id);
      assert.equal(map.title, '🚇 Métro de München — 地铁');
    });

    it('handles special HTML characters in title (stored as-is in JSON)', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Map with <em>HTML</em> & "quotes"', content: '{"html":true}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; title: string };
      createdMapIds.push(map.id);
      assert.equal(map.title, 'Map with <em>HTML</em> & "quotes"');
    });
  });

  describe('Empty update (no fields)', () => {
    it('accepts an empty update body', async () => {
      const res = await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        {},
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 200, 'Empty update should succeed (no-op)');
    });
  });

  describe('Description boundary values', () => {
    it('accepts description at exactly 1000 characters', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Max Desc', content: '{"x":1}', description: 'D'.repeat(1000) },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; description: string };
      createdMapIds.push(map.id);
      assert.equal(map.description.length, 1000);
    });

    it('rejects description at 1001 characters', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Over Desc', content: '{"x":1}', description: 'D'.repeat(1001) },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });
  });

  describe('Title boundary values', () => {
    it('accepts title at exactly 200 characters', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'T'.repeat(200), content: '{"x":1}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string };
      createdMapIds.push(map.id);
    });

    it('rejects title at 201 characters', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'T'.repeat(201), content: '{"x":1}' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('rejects empty string title on update', async () => {
      const res = await alice.putJson(
        `/test-org/api/maps/${ids.aliceMap1}`,
        { title: '' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });
  });

  describe('Thumbnail validation', () => {
    it('accepts valid base64 PNG thumbnail on create', async () => {
      const thumbnail = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Thumbnail Create Test', content: '{"thumb":true}', thumbnail },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; thumbnail: string };
      createdMapIds.push(map.id);
      assert.equal(map.thumbnail, thumbnail, 'Stored thumbnail should match input');
    });

    it('rejects thumbnail exceeding 200000 characters', async () => {
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Oversized Thumb', content: '{"x":1}', thumbnail: 'x'.repeat(200_001) },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 400);
    });

    it('accepts thumbnail at exactly 200000 characters', async () => {
      const thumbnail = 'x'.repeat(200_000);
      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Boundary Thumb', content: '{"x":1}', thumbnail },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(res.status, 201);
      const map = await res.json() as { id: string; thumbnail: string };
      createdMapIds.push(map.id);
      assert.equal(map.thumbnail.length, 200_000);
    });

    it('accepts empty string thumbnail on update', async () => {
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Empty Thumb Update', content: '{"x":1}', thumbnail: 'data:image/png;base64,abc' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };
      createdMapIds.push(id);

      const updateRes = await alice.putJson(
        `/test-org/api/maps/${id}`,
        { thumbnail: '' },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.equal(updateRes.status, 200);
      const updated = await updateRes.json() as { thumbnail: string };
      assert.equal(updated.thumbnail, '', 'Thumbnail should be cleared to empty string');
    });
  });

  describe('Concurrent operations (TOCTOU, bug B04)', () => {
    it('a delete on a vanished record throws P2025 — the error the routes translate', async () => {
      // Pins the Prisma error contract the PUT/DELETE/share handlers rely on.
      // The HTTP race below rarely triggers in-process (better-sqlite3 is
      // synchronous), so this asserts the error shape deterministically.
      await assert.rejects(
        () => prisma.mapProject.delete({ where: { id: 'no-such-map-id' } }),
        (err: unknown) => err instanceof Object && 'code' in err && err.code === 'P2025',
      );
    });

    it('concurrent DELETEs never produce a 500 — delete is idempotent', async () => {
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Race Delete', content: '{"x":1}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };

      // Fire several deletes at once so at least two pass the authorization
      // check before either Prisma delete lands (double-click / multi-tab race)
      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          alice.delete(`/test-org/api/maps/${id}`, { 'x-csrf-token': aliceCsrf }),
        ),
      );

      const statuses = responses.map((r) => r.status);
      assert.ok(statuses.includes(204), `At least one delete should succeed, got ${statuses}`);
      assert.ok(
        statuses.every((s) => s === 204 || s === 404),
        `No delete may 500 on the race, got ${statuses}`,
      );
    });

    it('concurrent PUT + DELETE never produce a 500', async () => {
      const createRes = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Race Update', content: '{"x":1}' },
        { 'x-csrf-token': aliceCsrf },
      );
      const { id } = await createRes.json() as { id: string };

      const responses = await Promise.all([
        alice.putJson(`/test-org/api/maps/${id}`, { title: 'Updated' }, { 'x-csrf-token': aliceCsrf }),
        alice.delete(`/test-org/api/maps/${id}`, { 'x-csrf-token': aliceCsrf }),
        alice.putJson(`/test-org/api/maps/${id}`, { title: 'Updated 2' }, { 'x-csrf-token': aliceCsrf }),
      ]);

      const statuses = responses.map((r) => r.status);
      assert.ok(
        statuses.every((s) => s === 200 || s === 204 || s === 404),
        `Expected only 200/204/404 on the race, got ${statuses}`,
      );
    });
  });

  describe('Content size boundary', () => {
    it('rejects content exceeding 25000000 characters', async () => {
      // Build a JSON string just over the limit: {"d":"xxx...xxx"}
      // The overhead of {"d":""} is 7 chars, so the value needs 25_000_001 - 7 = 24_999_994 chars
      const padding = 'x'.repeat(25_000_001 - 7);
      const content = `{"d":"${padding}"}`;

      const res = await alice.postJson(
        '/test-org/api/maps',
        { title: 'Oversized Content', content },
        { 'x-csrf-token': aliceCsrf },
      );
      assert.ok(
        res.status === 400 || res.status === 413,
        `Expected 400 or 413, got ${res.status}`,
      );
    });
  });
});
