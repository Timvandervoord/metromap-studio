-- Multi-organization support migration
-- Adds Organization, OrganizationMember tables and organizationId to MapProject

-- Step 1: Create Organization table
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isDefault" INTEGER NOT NULL DEFAULT 0,
    "config" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

-- Step 2: Insert the default organization
INSERT INTO "Organization" ("id", "slug", "name", "isDefault", "config", "updatedAt")
VALUES ('00000000-0000-4000-8000-000000000001', 'public', 'MetroMap Studio', 1, '{}', CURRENT_TIMESTAMP);

-- Step 3: Create OrganizationMember table
CREATE TABLE "OrganizationMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    CONSTRAINT "OrganizationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "OrganizationMember_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrganizationMember_userId_organizationId_key" ON "OrganizationMember"("userId", "organizationId");

-- Step 4: Migrate all existing users to the default organization
INSERT INTO "OrganizationMember" ("id", "role", "updatedAt", "userId", "organizationId")
SELECT
    lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))),
    'MEMBER',
    CURRENT_TIMESTAMP,
    "id",
    '00000000-0000-4000-8000-000000000001'
FROM "User";

-- Step 5: Recreate MapProject with organizationId (SQLite doesn't support ADD COLUMN NOT NULL without default on existing rows)
CREATE TABLE "MapProject_new" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL DEFAULT 'Untitled Map',
    "description" TEXT NOT NULL DEFAULT '',
    "isPublic" INTEGER NOT NULL DEFAULT 0,
    "content" TEXT NOT NULL DEFAULT '{}',
    "thumbnail" TEXT,
    "shareCode" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ownerId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
    CONSTRAINT "MapProject_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MapProject_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Copy existing maps, assigning them to the default organization
INSERT INTO "MapProject_new" ("id", "title", "description", "isPublic", "content", "thumbnail", "shareCode", "createdAt", "updatedAt", "ownerId", "organizationId")
SELECT "id", "title", "description", "isPublic", "content", "thumbnail", "shareCode", "createdAt", "updatedAt", "ownerId", '00000000-0000-4000-8000-000000000001'
FROM "MapProject";

-- Drop old table and rename
DROP TABLE "MapProject";
ALTER TABLE "MapProject_new" RENAME TO "MapProject";

-- Recreate indexes on MapProject
CREATE UNIQUE INDEX "MapProject_shareCode_key" ON "MapProject"("shareCode");
