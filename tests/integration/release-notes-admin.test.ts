/**
 * Integration tests for Release Notes admin CRUD.
 * Tests list, create, edit, delete via admin panel and API.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, baseUrl } from '../helpers/setup.js';
import { TestClient } from '../helpers/client.js';
import { loginAsAlice, loginAsAdmin, getCsrfToken } from '../helpers/auth.js';
import { prisma } from '../helpers/fixtures.js';

/** Helper to build URL-encoded form body */
function formBody(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

describe('Release Notes Admin', () => {
  let admin: TestClient;
  let alice: TestClient;
  let adminCsrf: string;

  const createdNoteIds: string[] = [];

  before(async () => {
    await startServer();
    admin = await loginAsAdmin(baseUrl);
    alice = await loginAsAlice(baseUrl);
    adminCsrf = await getCsrfToken(admin, 'test-org');
    await prisma.releaseNote.deleteMany({});
  });

  after(async () => {
    for (const id of createdNoteIds) {
      await prisma.releaseNote.delete({ where: { id } }).catch(() => {});
    }
    await prisma.releaseNote.deleteMany({});
    await stopServer();
  });

  describe('GET /admin/release-notes — List page', () => {
    it('admin can view release notes list', async () => {
      const res = await admin.get('/admin/release-notes');
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('Release Notes'));
    });

    it('regular user gets 403', async () => {
      const res = await alice.get('/admin/release-notes');
      assert.equal(res.status, 403);
    });
  });

  describe('POST /admin/release-notes — Create (PRG)', () => {
    it('admin can create a release note', async () => {
      const csrf = await admin.fetchCsrfToken('/admin/release-notes/new');
      const res = await admin.request('/admin/release-notes', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody({
          _csrf: csrf,
          version: '1.0.0',
          date: '2026-03-28',
          items: JSON.stringify([
            { type: 'new', text: 'Added welcome screen' },
            { type: 'fix', text: 'Fixed login bug' },
          ]),
        }),
      });
      assert.equal(res.status, 302);

      const note = await prisma.releaseNote.findFirst({ where: { version: '1.0.0' } });
      assert.ok(note);
      createdNoteIds.push(note.id);
      const items = JSON.parse(note.items);
      assert.equal(items.length, 2);
      assert.equal(items[0].type, 'new');
    });

    it('rejects invalid items JSON', async () => {
      const csrf = await admin.fetchCsrfToken('/admin/release-notes/new');
      const res = await admin.request('/admin/release-notes', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody({
          _csrf: csrf,
          version: '1.0.1',
          date: '2026-03-28',
          items: 'not valid json',
        }),
      });
      assert.equal(res.status, 200); // Re-renders form
    });

    it('rejects missing version', async () => {
      const csrf = await admin.fetchCsrfToken('/admin/release-notes/new');
      const res = await admin.request('/admin/release-notes', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody({
          _csrf: csrf,
          version: '',
          date: '2026-03-28',
          items: JSON.stringify([{ type: 'new', text: 'test' }]),
        }),
      });
      assert.equal(res.status, 200); // Re-renders form with error
    });

    it('regular user cannot create', async () => {
      const csrf = await alice.fetchCsrfToken('/test-org/maps/new');
      const res = await alice.request('/admin/release-notes', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody({
          _csrf: csrf,
          version: '9.9.9',
          date: '2026-03-28',
          items: JSON.stringify([{ type: 'new', text: 'test' }]),
        }),
      });
      assert.equal(res.status, 403);
    });
  });

  describe('POST /admin/release-notes/:id — Update (PRG)', () => {
    it('admin can update a release note', async () => {
      const note = await prisma.releaseNote.findFirst({ where: { version: '1.0.0' } });
      assert.ok(note);

      const csrf = await admin.fetchCsrfToken(`/admin/release-notes/${note.id}/edit`);
      const res = await admin.request(`/admin/release-notes/${note.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody({
          _csrf: csrf,
          version: '1.0.0-updated',
          date: '2026-03-29',
          items: JSON.stringify([{ type: 'improvement', text: 'Updated item' }]),
        }),
      });
      assert.equal(res.status, 302);

      const updated = await prisma.releaseNote.findUnique({ where: { id: note.id } });
      assert.equal(updated?.version, '1.0.0-updated');
    });

    it('returns 404 for non-existent release note', async () => {
      const csrf = await getCsrfToken(admin, 'test-org');
      const res = await admin.request('/admin/release-notes/non-existent-id', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody({
          _csrf: csrf,
          version: '1.0.0',
          date: '2026-03-28',
          items: JSON.stringify([{ type: 'new', text: 'test' }]),
        }),
      });
      assert.equal(res.status, 404);
    });
  });

  describe('DELETE /admin/api/release-notes/:id', () => {
    it('admin can delete a release note', async () => {
      const note = await prisma.releaseNote.create({
        data: {
          version: 'to-delete',
          date: new Date(),
          items: JSON.stringify([{ type: 'fix', text: 'temporary' }]),
        },
      });

      const res = await admin.delete(`/admin/api/release-notes/${note.id}`, {
        'x-csrf-token': adminCsrf,
      });
      assert.equal(res.status, 204);

      const deleted = await prisma.releaseNote.findUnique({ where: { id: note.id } });
      assert.equal(deleted, null);
    });

    it('regular user gets 403', async () => {
      const aliceCsrf = await alice.fetchCsrfToken('/test-org/maps/new');
      const res = await alice.delete('/admin/api/release-notes/any-id', {
        'x-csrf-token': aliceCsrf,
      });
      assert.equal(res.status, 403);
    });
  });

  describe('GET /admin/release-notes/:id/edit — Edit form', () => {
    it('admin can view edit form', async () => {
      const note = await prisma.releaseNote.findFirst();
      assert.ok(note);
      const res = await admin.get(`/admin/release-notes/${note.id}/edit`);
      assert.equal(res.status, 200);
    });

    it('returns 404 for non-existent note', async () => {
      const res = await admin.get('/admin/release-notes/non-existent-id/edit');
      assert.equal(res.status, 404);
    });
  });
});
