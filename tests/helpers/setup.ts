/**
 * @fileoverview Global test setup and teardown for integration tests.
 *
 * Provides `startServer()` and `stopServer()` lifecycle functions designed
 * to be called from `before()` / `after()` hooks in `node:test` suites.
 *
 * The server starts on port 0 (OS-assigned) so tests can run in parallel
 * without port conflicts. The assigned URL is exported as `baseUrl`.
 *
 * Safety: refuses to run unless `DATABASE_URL` contains `"test"` to prevent
 * accidental data loss against the production database.
 *
 * @module tests/helpers/setup
 * @requires {@link module:app} - Express application
 * @requires {@link module:tests/helpers/fixtures} - Seed / cleanup functions
 */
import { type Server } from 'node:http';
import app from '../../src/app.js';
import { seed, cleanup, disconnect, prisma } from './fixtures.js';

/**
 * Base URL of the running test server (e.g. `http://localhost:54321`).
 * Set by {@link startServer}, empty string until then.
 */
export let baseUrl = '';

/** HTTP server instance, null when not running. */
let server: Server | null = null;

/**
 * Safety guard: refuse to run tests against a non-test database.
 *
 * @throws {Error} If `DATABASE_URL` does not contain the substring `"test"`.
 */
function assertTestDatabase(): void {
  const dbUrl = process.env.DATABASE_URL ?? '';
  if (!dbUrl.includes('test')) {
    throw new Error(
      `REFUSED: Tests may only run against a test database. ` +
      `DATABASE_URL does not contain "test": ${dbUrl.substring(0, 40)}...`,
    );
  }
}

/**
 * Start the Express server on a random OS-assigned port and seed the test database.
 *
 * Performs in order:
 * 1. Assert we're running against a test database
 * 2. Enable WAL mode for SQLite (concurrent read support)
 * 3. Seed deterministic test data via {@link seed}
 * 4. Start the HTTP server on port 0
 * 5. Set {@link baseUrl} to the assigned address
 *
 * @example
 * ```ts
 * before(async () => { await startServer(); });
 * ```
 */
export async function startServer(): Promise<void> {
  assertTestDatabase();

  // Enable WAL mode for SQLite
  await prisma.$queryRaw`PRAGMA journal_mode = WAL;`;

  // Seed test data
  await seed();

  // Start server on port 0 (OS picks a free port)
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server!.address();
      if (typeof addr === 'object' && addr) {
        baseUrl = `http://localhost:${addr.port}`;
      }
      resolve();
    });
  });
}

/**
 * Stop the HTTP server, clean up all test data, and disconnect Prisma.
 *
 * @example
 * ```ts
 * after(async () => { await stopServer(); });
 * ```
 */
export async function stopServer(): Promise<void> {
  if (server) {
    await new Promise<void>((resolve) => {
      server!.close(() => resolve());
    });
    server = null;
  }

  await cleanup();
  await disconnect();
}
