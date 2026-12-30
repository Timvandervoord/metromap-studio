/**
 * @fileoverview Prisma CLI configuration (required since Prisma 7).
 *
 * Replaces the implicit `.env` auto-loading and `package.json#prisma` config
 * from Prisma 6. The CLI (migrate/generate/db push/studio) reads this file.
 *
 * Env resolution order: existing `process.env` wins (e.g. Docker env vars or
 * `node --env-file=.env.test`), then `.env` via dotenv. `quiet: true` suppresses
 * the missing-file warning in production Docker where no `.env` exists.
 */
import dotenv from 'dotenv';
import { defineConfig, env } from 'prisma/config';

dotenv.config({ quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
