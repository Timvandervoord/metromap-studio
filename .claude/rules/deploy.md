---
paths:
  - "Dockerfile"
  - "docker-*"
  - "docker-compose*"
  - ".dockerignore"
  - "package.json"
  - "package-lock.json"
  - "prisma.config.ts"
  - "prisma/schema.prisma"
  - "tsconfig*.json"
  - ".env*"
---

# Build, dependencies and deployment

## Docker / Deployment

- Do NOT use `USER node` — host volume permissions can override container `chown`.
- `trust proxy: 1` required behind the reverse proxy (secure cookies + rate limiter).
- `SESSION_DB_DIR` controls `sessions.db` location (`/data` in Docker).
- `docker-entrypoint.sh` runs `prisma migrate deploy` — idempotent on every restart.
- `dotenv.config({ quiet: true })` suppresses missing `.env` warning in production Docker.
- Both `npm ci` lines pass a build-only `DATABASE_URL` placeholder inline: `prisma.config.ts` resolves `env('DATABASE_URL')` eagerly, so the postinstall `prisma generate` fails without it. Inline (not `ENV`) keeps it out of the image.
- BuildKit builds both stages in **parallel** — an error reported for `stage-1` usually hits `builder` too; the faster stage just fails first.
- **The test suite never exercises `dist/`** (everything runs through `tsx`). After changing the build, Prisma generator settings or tsconfig, verify manually: `npm run build && PORT=3999 node dist/server.js` then `curl localhost:3999/health`. A broken `dist/` is invisible to `npm run verify`.
- `schema.prisma` pins `importFileExtension = "js"`. Without it the generator sniffs for a `tsconfig.json` to pick the extension; in the builder stage postinstall runs *before* `tsconfig.json` is copied, so it emitted `.ts` specifiers that survive `tsc` → `ERR_MODULE_NOT_FOUND` on `node dist/server.js` (production-only crash, 2026-08-06).

## Lock file

- Docker installs with npm 10; npm 11 (Node 24 on the Mac) drops `node_modules/picomatch` from `package-lock.json` on `npm install`
  and `npm ci` then fails in the build with "Missing: picomatch". `lockfile.test.ts` catches it. Repair with npm 10:
  `npx npm@10 install --package-lock-only --ignore-scripts`.

## Dependency Notes

- **Deliberately held back** (2026-12-06): `prisma` 8 (still RC, even though npm tags it `latest`), `@types/node` stays on
  22 to match the Node 22 runtime in Docker.
- `npm overrides` only touch the sqlite3 build chain (`connect-sqlite3` → `sqlite3` → `node-gyp`), build-time only.
  Docker installs the prebuilt sqlite3 binary; node-gyp is just the compile fallback.
  - `node-gyp` ^12: drops make-fetch-happen/cacache/glob/minimatch (and their advisories). **Not 13**: that one needs
    Node ≥ 22.22.2 / 24.15.
  - `tar` stays on 7: tar 8 is a new streamless API and node-gyp calls `tar.extract()` as a stream, so forcing 8
    breaks source builds. The remaining tar advisories only touch unpacking the Node headers during such a build.
- Known accepted audit finding: `effect` ReDoS via `@prisma/config` (pins `effect@3.20.0`; the fix only exists in
  effect 4). It only parses our own Prisma config in the CLI and can't be reached from outside.
- `npm audit` also lists `mysql2` (seen 2026-12-31): it comes with the Prisma CLI, and this app only uses SQLite.
- Testing a sqlite3 source build: `npm rebuild sqlite3 --build-from-source` **fails in this checkout because of the
  spaces in its path** (make splits the node-addon-api include). Test in a copy under a path without spaces.
