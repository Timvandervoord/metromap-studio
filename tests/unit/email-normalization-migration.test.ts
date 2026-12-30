/**
 * Tests for the 20261217120000_normalize_user_emails migration.
 *
 * The suite itself runs on `db push`, so no migration is ever exercised by it.
 * This test builds a scratch database from every earlier migration, seeds the
 * duplicate-account situations found in production data, applies the new
 * migration and checks that nobody loses a map, a membership or admin rights.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../prisma/migrations');
const TARGET = '20261217120000_normalize_user_emails';

function migrationSql(name: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8');
}

describe(`migration ${TARGET}`, () => {
  let dir: string;
  let db: DatabaseSync;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-migration-'));
    db = new DatabaseSync(path.join(dir, 'test.db'));

    const earlier = fs.readdirSync(MIGRATIONS_DIR)
      .filter(n => /^\d{14}_/.test(n) && n < TARGET)
      .sort();
    for (const name of earlier) db.exec(migrationSql(name));

    const now = Date.now();
    db.exec(`
      INSERT INTO "Organization" ("id","slug","name","updatedAt") VALUES
        ('org1','one','One',${now}), ('org2','two','Two',${now});

      -- Group "tim": three spellings. Prisma 6 wrote integer dates, Prisma 7
      -- writes ISO text; t2 logged in most recently, but only as an integer,
      -- which a naive ORDER BY would rank below any text value.
      INSERT INTO "User" ("id","email","role","lastLogin","createdAt","updatedAt") VALUES
        ('t1','Tim@X.nl','USER','2026-08-06T13:00:00.000+00:00',1700000000000,${now}),
        ('t2','tim@x.nl','USER',1790000000000,1710000000000,${now}),
        ('t3',' TIM@X.NL ','USER',NULL,1720000000000,${now}),
      -- Group "admin": the ADMIN account wins even though it never logged in.
        ('a1','Admin@Y.nl','ADMIN',NULL,1700000000000,${now}),
        ('a2','admin@y.nl','USER','2026-09-01T00:00:00.000+00:00',1690000000000,${now}),
      -- Single mixed-case account: only lowercased.
        ('s1','Solo@Z.nl','USER',NULL,1700000000000,${now}),
        ('p1','plain@q.nl','USER',NULL,1700000000000,${now});

      INSERT INTO "MapProject" ("id","title","content","ownerId","organizationId","updatedAt") VALUES
        ('m1','One','{}','t1','org1',${now}),
        ('m2','Two','{}','t2','org1',${now}),
        ('m3','Three','{}','t3','org2',${now}),
        ('m4','Admin map','{}','a2','org1',${now});

      INSERT INTO "OrganizationMember" ("id","userId","organizationId","updatedAt") VALUES
        ('om1','t1','org1',${now}), ('om2','t2','org1',${now}), ('om3','t3','org2',${now}),
        ('om4','a2','org1',${now}), ('om5','s1','org1',${now});

      INSERT INTO "OtpCode" ("id","code","expiresAt","userId") VALUES ('o1','h',${now},'t1');
    `);

    db.exec(migrationSql(TARGET));
  });

  after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // node:sqlite returns null-prototype rows; spread them into plain objects.
  const all = (sql: string) => db.prepare(sql).all().map(row => ({ ...row }));

  it('leaves one account per address, all lowercased and trimmed', () => {
    const users = all(`SELECT "id","email","role" FROM "User"
      WHERE "id" IN ('t1','t2','t3','a1','a2','s1','p1') ORDER BY "email"`);
    assert.deepEqual(users, [
      { id: 'a1', email: 'admin@y.nl', role: 'ADMIN' },
      { id: 'p1', email: 'plain@q.nl', role: 'USER' },
      { id: 's1', email: 'solo@z.nl', role: 'USER' },
      { id: 't2', email: 'tim@x.nl', role: 'USER' },
    ]);
  });

  it('keeps the most recently used account, comparing integer and text dates correctly', () => {
    const owners = all(`SELECT DISTINCT "ownerId" FROM "MapProject" WHERE "id" IN ('m1','m2','m3')`);
    assert.deepEqual(owners, [{ ownerId: 't2' }]);
  });

  it('keeps the admin account when one of the duplicates is an admin', () => {
    const owner = all(`SELECT "ownerId" FROM "MapProject" WHERE "id" = 'm4'`);
    assert.deepEqual(owner, [{ ownerId: 'a1' }]);
  });

  it('loses no map', () => {
    assert.deepEqual(all(`SELECT count(*) AS n FROM "MapProject"`), [{ n: 4 }]);
  });

  it('carries every membership over to the survivor without duplicates', () => {
    const memberships = all(
      `SELECT "userId","organizationId" FROM "OrganizationMember" ORDER BY "userId","organizationId"`,
    );
    assert.deepEqual(memberships, [
      { userId: 'a1', organizationId: 'org1' },
      { userId: 's1', organizationId: 'org1' },
      { userId: 't2', organizationId: 'org1' },
      { userId: 't2', organizationId: 'org2' },
    ]);
  });

  it('drops login codes of merged-away accounts and the scratch table', () => {
    assert.deepEqual(all(`SELECT count(*) AS n FROM "OtpCode"`), [{ n: 0 }]);
    assert.deepEqual(all(`SELECT name FROM sqlite_temp_master WHERE name = '_EmailMerge'`), []);
  });
});
