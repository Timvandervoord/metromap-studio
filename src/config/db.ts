/**
 * @fileoverview Prisma client singleton and database initialization.
 *
 * Provides the shared `prisma` client instance used by all services.
 * On initialization, enables SQLite WAL (Write-Ahead Logging) mode for
 * concurrent read/write support.
 *
 * WAL mode is critical for this application because the Express server
 * handles concurrent requests that may read and write simultaneously.
 * Without WAL, SQLite would return `SQLITE_BUSY` errors under load.
 *
 * @module config/db
 */
import { PrismaClient } from '../generated/prisma/client.js';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import env from './env.js';

/**
 * Shared Prisma client singleton.
 *
 * Since Prisma 7, a driver adapter is required — SQLite access goes through
 * `better-sqlite3`. All database access in the application uses this instance.
 */
const adapter = new PrismaBetterSqlite3({ url: env.DATABASE_URL });
export const prisma = new PrismaClient({ adapter });

/**
 * Initialize the database connection and enable WAL mode.
 *
 * Called once during server bootstrap in `server.ts`, which also schedules the
 * hourly auth cleanup (`cleanupAuthData` in the auth service).
 *
 * @throws {Error} If the database connection fails or WAL mode cannot be set
 */
export async function initDatabase(): Promise<void> {
  await prisma.$queryRaw`PRAGMA journal_mode = WAL;`;
}
