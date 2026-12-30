/**
 * @fileoverview Server bootstrap — starts Express and handles graceful shutdown.
 *
 * Entry point for the application. Starts the HTTP server on `env.PORT`,
 * initializes the database (WAL mode), schedules the hourly auth cleanup, and registers signal
 * handlers for graceful shutdown on SIGINT/SIGTERM.
 *
 * Graceful shutdown process:
 * 1. Stop accepting new connections (`server.close()`)
 * 2. Wait for existing requests to complete
 * 3. Disconnect Prisma client
 * 4. Exit process
 * 5. Force exit after 10 seconds if shutdown stalls
 *
 * @module server
 * @requires {@link module:app} - Configured Express application
 * @requires {@link module:config/env} - For PORT and APP_URL
 * @requires {@link module:config/db} - For database initialization and disconnection
 */
import app from './app.js';
import env from './config/env.js';
import { prisma, initDatabase } from './config/db.js';
import { cleanupAuthData, ensureAdmin } from './modules/auth/auth.service.js';

await initDatabase();

if (env.ADMIN_EMAIL && (await ensureAdmin(env.ADMIN_EMAIL))) {
  console.log('[MetroMap Studio] ADMIN_EMAIL now has the admin role.');
}
if ((await prisma.user.count({ where: { role: 'ADMIN' } })) === 0) {
  console.warn('[MetroMap Studio] There is no admin yet. Set ADMIN_EMAIL to your address and restart.');
}

// --- Hourly auth cleanup (spent OTP codes, accounts that never verified) ---
// Runs once at startup, then every hour; unref'd so it never blocks shutdown.
const AUTH_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const runAuthCleanup = async () => {
  try {
    const { codes, users } = await cleanupAuthData();
    if (codes > 0 || users > 0) {
      console.log(`[Auth Cleanup] Removed ${codes} spent login codes and ${users} unverified accounts.`);
    }
  } catch (err) {
    console.error('[Auth Cleanup] Error:', err);
  }
};
void runAuthCleanup();
setInterval(runAuthCleanup, AUTH_CLEANUP_INTERVAL_MS).unref();

const server = app.listen(env.PORT, () => {
  console.log(`[MetroMap Studio] Server running at ${env.APP_URL}`);
  console.log(`[MetroMap Studio] Environment: ${env.NODE_ENV}`);
});

// --- Request Timeouts (slowloris / slow body protection) ---
server.requestTimeout = 30_000;  // 30 seconds max for full request
server.headersTimeout = 15_000;  // 15 seconds max for headers

/**
 * Graceful shutdown handler.
 * Closes HTTP server and disconnects database before exiting.
 * @param signal - The OS signal that triggered shutdown
 */
const shutdown = (signal: string) => {
  console.log(`\n[MetroMap Studio] ${signal} received. Shutting down gracefully...`);
  server.close(async () => {
    await prisma.$disconnect();
    console.log('[MetroMap Studio] Database disconnected. Goodbye.');
    process.exit(0);
  });

  // Force exit after 10 seconds if graceful shutdown stalls
  setTimeout(() => {
    console.error('[MetroMap Studio] Forced shutdown after timeout.');
    process.exit(1);
  }, 10_000);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
