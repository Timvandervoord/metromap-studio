/**
 * @fileoverview Database seed script for initial development setup.
 *
 * Run via `npx prisma db seed` (configured in `package.json` under `prisma.seed`).
 * Creates the minimum data needed for a working development environment:
 * 1. An admin user (`ADMIN_EMAIL`, or `admin@example.com`, with `ADMIN` role)
 * 2. Membership in the default organization (`public`)
 * 3. A sample map for testing the editor
 *
 * Uses `upsert` for idempotency — safe to run multiple times.
 *
 * @module prisma/seed
 * @requires {@link @prisma/client} - Database access
 */
import { prisma } from '../src/config/db.js';

/**
 * The well-known UUID of the default `public` organization.
 * Matches the ID inserted by the Prisma migration that creates the default org.
 */
const DEFAULT_ORG_ID = '00000000-0000-4000-8000-000000000001';

const ADMIN_EMAIL = (process.env['ADMIN_EMAIL'] || 'admin@example.com').trim().toLowerCase();

/**
 * Seed the database with initial development data.
 *
 * @throws {PrismaClientKnownRequestError} If the default org doesn't exist yet
 *   (run `prisma migrate deploy` first).
 */
async function main() {
  // Create admin user
  const admin = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: { role: 'ADMIN' },
    create: {
      email: ADMIN_EMAIL,
      role: 'ADMIN',
    },
  });

  console.log('Created admin user:', admin.email);

  // Ensure admin is a member of the default organization
  await prisma.organizationMember.upsert({
    where: {
      userId_organizationId: {
        userId: admin.id,
        organizationId: DEFAULT_ORG_ID,
      },
    },
    update: {},
    create: {
      userId: admin.id,
      organizationId: DEFAULT_ORG_ID,
    },
  });

  console.log('Added admin to default organization');

  // Create a sample map
  const sampleMap = await prisma.mapProject.upsert({
    where: { id: 'sample-map-001' },
    update: {},
    create: {
      id: 'sample-map-001',
      title: 'Sample Learning Path',
      description: 'A demo metro map showing a sample learning path.',
      ownerId: admin.id,
      organizationId: DEFAULT_ORG_ID,
      isPublic: true,
      shareCode: 'demo123',
      content: JSON.stringify({ version: '1.0', stations: [], lines: [] }),
    },
  });

  console.log('Created sample map:', sampleMap.title);

  // Seed release notes based on git history
  const releaseNotes = [
    {
      id: 'release-1.0.0',
      version: '1.0.0',
      date: new Date('2026-02-10'),
      items: JSON.stringify([
        { type: 'new', text: 'Multi-organisatie platform met passwordless login en beheeromgeving' },
        { type: 'new', text: 'Security audit afgerond: XSS, CSRF, rate limiting en CSP nonces' },
        { type: 'new', text: 'Docker productie-deployment met automatische migraties' },
      ]),
    },
    {
      id: 'release-1.1.0',
      version: '1.1.0',
      date: new Date('2026-03-20'),
      items: JSON.stringify([
        { type: 'new', text: 'Kaarten delen via link, SEO-optimalisatie en kleurvolgorde per organisatie' },
        { type: 'improvement', text: 'Editor interface opgesplitst in logische componenten' },
        { type: 'improvement', text: 'Test suite uitgebreid van 101 naar 286 geautomatiseerde tests' },
      ]),
    },
    {
      id: 'release-1.2.0',
      version: '1.2.0',
      date: new Date('2026-03-25'),
      items: JSON.stringify([
        { type: 'new', text: 'Tekstopmaak voor titels met lettertype, grootte en kleurkeuze' },
        { type: 'new', text: 'Inline tekst bewerken met multi-line editor en kleurenkiezer' },
        { type: 'fix', text: 'SVG import, canvas-grootte herstel en undo-problemen opgelost' },
      ]),
    },
    {
      id: 'release-1.2.4',
      version: '1.2.4',
      date: new Date('2026-03-28'),
      items: JSON.stringify([
        { type: 'new', text: 'Vrije tekst op het canvas, font styling per station en welkomscherm' },
        { type: 'fix', text: 'Login voor niet-public organisaties, OTP race condition en SVG upload' },
        { type: 'improvement', text: 'Security review: 13 issues opgelost en volledige documentatie' },
      ]),
    },
  ];

  for (const note of releaseNotes) {
    await prisma.releaseNote.upsert({
      where: { id: note.id },
      update: { version: note.version, date: note.date, items: note.items },
      create: note,
    });
  }

  console.log(`Seeded ${releaseNotes.length} release notes`);
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
