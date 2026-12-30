#!/usr/bin/env bash
#
# Run the app for a browser check, on a throwaway database with the seed data.
# Never touches the development database. Mail is printed, not sent, so login
# codes appear in this output. Ctrl-C (or killing the process) cleans up.
#
#   npm run serve:test             # http://localhost:3998
#   PORT=4001 npm run serve:test
#
set -euo pipefail
cd "$(dirname "$0")/.."

WORK="$(mktemp -d /tmp/metromap-test-serve.XXXXXX)"
trap 'kill "${pid:-}" 2>/dev/null || true; rm -rf "$WORK"' EXIT
trap 'exit 0' INT TERM

export NODE_ENV=development PORT="${PORT:-3998}"
export DATABASE_URL="file:$WORK/test.db" SESSION_DB_DIR="$WORK"
export APP_URL="http://localhost:$PORT"

npm run --silent build:client
node --env-file=.env.test node_modules/prisma/build/index.js migrate deploy >"$WORK/migrate.out" 2>&1 ||
  { cat "$WORK/migrate.out"; exit 1; }
node --import tsx --env-file=.env.test prisma/seed.ts >"$WORK/seed.out" 2>&1 ||
  { cat "$WORK/seed.out"; exit 1; }

node --import tsx --env-file=.env.test src/server.ts &
pid=$!
wait "$pid"
