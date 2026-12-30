/** Startup configuration: what a new installation gets wrong must stop the server with a readable message. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

/** Load env.ts in a fresh process with exactly these settings. */
function load(overrides: Record<string, string | undefined>) {
  const env: Record<string, string | undefined> = {
    PATH: process.env['PATH'], DOTENV_CONFIG_PATH: '/dev/null',
    NODE_ENV: 'production', DATABASE_URL: 'file:/tmp/test.db', APP_URL: 'https://maps.example.org',
    SESSION_SECRET: 'a'.repeat(64), CSRF_SECRET: '', TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '',
    SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FROM: 'a@example.com', ADMIN_EMAIL: '',
    ...overrides,
  };
  const code = "import('./src/config/env.ts').then(m => console.log(JSON.stringify(m.default)))";
  const run = spawnSync(process.execPath, ['--import', 'tsx', '-e', code], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' });
  return { status: run.status, stderr: run.stderr, env: run.status === 0 ? JSON.parse(run.stdout) : null };
}

describe('environment validation', () => {
  it('treats empty optional settings as not set', () => {
    const { status, env, stderr } = load({});
    assert.equal(status, 0, stderr);
    for (const key of ['CSRF_SECRET', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'ADMIN_EMAIL']) {
      assert.equal(env[key], undefined, key);
    }
  });

  it('normalizes ADMIN_EMAIL like every other address', () => {
    assert.equal(load({ ADMIN_EMAIL: ' Admin@Example.com ' }).env.ADMIN_EMAIL, 'admin@example.com');
  });

  it('has a source link by default and accepts only a web address', () => {
    assert.match(load({ SOURCE_URL: '' }).env.SOURCE_URL, /^https:\/\/github\.com\//);
    assert.equal(load({ SOURCE_URL: 'javascript:alert(1)' }).status, 1);
  });

  it('refuses a published example secret in production', () => {
    const { status, stderr } = load({ SESSION_SECRET: 'change-me-to-a-random-string-of-at-least-32-chars' });
    assert.equal(status, 1);
    assert.match(stderr, /SESSION_SECRET: still has the example value/);
  });

  it('refuses production without APP_URL', () => {
    const { status, stderr } = load({ APP_URL: '' });
    assert.equal(status, 1);
    assert.match(stderr, /APP_URL/);
  });
});

describe('a fresh installation', () => {
  it('contains no migration that creates a user account', () => {
    for (const dir of fs.readdirSync('prisma/migrations', { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const sql = fs.readFileSync(`prisma/migrations/${dir.name}/migration.sql`, 'utf8');
      assert.doesNotMatch(sql, /INSERT INTO "User"[^;]*VALUES/i, dir.name);
    }
  });
});
