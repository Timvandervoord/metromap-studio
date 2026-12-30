-- Normalize every user email to trimmed lowercase, merging accounts that only
-- differed in case or surrounding whitespace ("Tim@x.nl" vs "tim@x.nl").
-- The application lowercases addresses from now on; without this migration
-- such users would land in yet another account instead of their own.
--
-- Survivor per address: an ADMIN first, then the most recent login, then the
-- oldest account. Its maps and memberships absorb those of the others.
--
-- Dates are compared as epoch milliseconds: rows written by Prisma 6 hold
-- integers, rows written by Prisma 7 hold ISO-8601 text, and SQLite would
-- otherwise sort every integer before every string.

CREATE TEMP TABLE "_EmailMerge" AS
SELECT u."id" AS "fromId",
       (SELECT k."id"
          FROM "User" k
         WHERE lower(trim(k."email")) = lower(trim(u."email"))
         ORDER BY (k."role" = 'ADMIN') DESC,
                  (CASE typeof(k."lastLogin")
                     WHEN 'integer' THEN k."lastLogin"
                     WHEN 'real'    THEN k."lastLogin"
                     WHEN 'text'    THEN CAST(strftime('%s', k."lastLogin") AS INTEGER) * 1000
                   END) IS NULL,
                  (CASE typeof(k."lastLogin")
                     WHEN 'integer' THEN k."lastLogin"
                     WHEN 'real'    THEN k."lastLogin"
                     WHEN 'text'    THEN CAST(strftime('%s', k."lastLogin") AS INTEGER) * 1000
                   END) DESC,
                  (CASE typeof(k."createdAt")
                     WHEN 'integer' THEN k."createdAt"
                     WHEN 'real'    THEN k."createdAt"
                     WHEN 'text'    THEN CAST(strftime('%s', k."createdAt") AS INTEGER) * 1000
                   END) ASC,
                  k."id" ASC
         LIMIT 1) AS "toId"
  FROM "User" u;

DELETE FROM "_EmailMerge" WHERE "fromId" = "toId";

-- Maps move to the surviving account.
UPDATE "MapProject"
   SET "ownerId" = (SELECT "toId" FROM "_EmailMerge" WHERE "fromId" = "MapProject"."ownerId")
 WHERE "ownerId" IN (SELECT "fromId" FROM "_EmailMerge");

-- Memberships are copied where the survivor lacks them (unique on userId + organizationId).
INSERT OR IGNORE INTO "OrganizationMember" ("id", "createdAt", "updatedAt", "userId", "organizationId")
SELECT lower(hex(randomblob(16))), m."createdAt", m."updatedAt", e."toId", m."organizationId"
  FROM "OrganizationMember" m
  JOIN "_EmailMerge" e ON e."fromId" = m."userId";

-- Explicit deletes instead of relying on ON DELETE CASCADE, which needs
-- foreign_keys enabled on the migration connection.
DELETE FROM "OrganizationMember" WHERE "userId" IN (SELECT "fromId" FROM "_EmailMerge");
DELETE FROM "OtpCode" WHERE "userId" IN (SELECT "fromId" FROM "_EmailMerge");
DELETE FROM "User" WHERE "id" IN (SELECT "fromId" FROM "_EmailMerge");

UPDATE "User" SET "email" = lower(trim("email")) WHERE "email" <> lower(trim("email"));

DROP TABLE "_EmailMerge";
