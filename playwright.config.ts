/**
 * @fileoverview Browser regression tests: `npm run verify:browser`.
 *
 * Runs the real app through `scripts/serve-test.sh` on a throwaway database. Its output goes to a file, because the
 * login codes are printed there. Everything temporary stays outside the project folder, which may be a synced one.
 */
import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = Number(process.env['BROWSER_TEST_PORT'] ?? 3997);
// The config is loaded again in every worker; the environment carries the folder over.
const work = (process.env['BROWSER_TEST_DIR'] ??= fs.mkdtempSync(path.join(os.tmpdir(), 'metromap-browser-')));
process.env['BROWSER_TEST_SERVER_LOG'] = path.join(work, 'server.log');

export default defineConfig({
  testDir: 'tests/browser',
  outputDir: path.join(work, 'results'),
  // No platform in the name: the snapshots hold drawing attributes, not pixels.
  snapshotPathTemplate: '{testDir}/snapshots/{arg}{ext}',
  fullyParallel: true,
  workers: 4,
  timeout: 30_000,
  forbidOnly: !!process.env['CI'],
  reporter: [['line']],
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'bash scripts/serve-test.sh >"$BROWSER_TEST_SERVER_LOG" 2>&1',
    url: `http://localhost:${port}/health`,
    env: { PORT: String(port) },
    reuseExistingServer: false,
    timeout: 60_000,
    // Lets the script remove its database.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
});
