#!/usr/bin/env bash
#
# The one check to run before calling a change done: type checks, asset-version
# consistency, migrations against the schema and tests, in parallel, with output
# limited to what failed. Editor changes also need `npm run verify:browser`.
#
#   npm run verify                       # everything
#   npm run verify -- maps-api shared    # type checks + matching test files only
#
# Every test file gets its own fresh database and session store in a temp dir
# outside the Nextcloud folder, so files can run side by side, nothing depends
# on /tmp/metromap-test.db, and schema changes need no separate sync.
#
#   JOBS   parallel test files (4)
#
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

WORK="$(mktemp -d /tmp/metromap-test.XXXXXX)" || exit 1
trap 'rm -rf "$WORK"' EXIT
export WORK

run_file() {
  local name dir
  name="$(basename "$1" .test.ts)"
  dir="$WORK/$name"
  mkdir -p "$dir" && cp "$WORK/template-test.db" "$dir/test.db"
  DATABASE_URL="file:$dir/test.db" SESSION_DB_DIR="$dir" \
    node --import tsx --env-file=.env.test --test --test-reporter=spec "$1" \
    >"$WORK/$name.log" 2>&1 || echo "$name" >>"$WORK/failed"
}
export -f run_file

files=()
while IFS= read -r file; do
  if [ $# -eq 0 ]; then files+=("$file"); continue; fi
  for pattern in "$@"; do
    case "$(basename "$file")" in *"$pattern"*) files+=("$file"); break ;; esac
  done
done < <(find tests/unit tests/integration -name '*.test.ts' | sort)
if [ ${#files[@]} -eq 0 ]; then echo "No test file matches: $*"; exit 1; fi

status=0

npx tsc -p tsconfig.json --noEmit >"$WORK/tsc-server.out" 2>&1 & server_pid=$!
# Builds public/js as well: that output is not in git and the tests request it.
npx tsc -p tsconfig.client.json --tsBuildInfoFile "$WORK/client.tsbuildinfo" >"$WORK/tsc-client.out" 2>&1 & client_pid=$!

# The tests build their database from the schema; production gets it from the migrations.
(
  export DATABASE_URL="file:$WORK/migrated-test.db"
  prisma() { node --env-file=.env.test node_modules/prisma/build/index.js "$@"; }
  prisma migrate deploy && prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
) >"$WORK/migrations.out" 2>&1 & migrations_pid=$!

if ! DATABASE_URL="file:$WORK/template-test.db" node --env-file=.env.test \
  node_modules/prisma/build/index.js db push >"$WORK/db.out" 2>&1; then
  echo "FAIL test database"; tail -20 "$WORK/db.out"; status=1
else
  wait "$client_pid" # reported below
  printf '%s\0' "${files[@]}" | xargs -0 -n 1 -P "${JOBS:-4}" bash -c 'run_file "$1"' _
fi

wait "$server_pid" || { echo "FAIL types (server)"; head -30 "$WORK/tsc-server.out"; status=1; }
wait "$client_pid" || { echo "FAIL types (client)"; head -30 "$WORK/tsc-client.out"; status=1; }
wait "$migrations_pid" || { echo "FAIL migrations do not lead to schema.prisma"; tail -30 "$WORK/migrations.out"; status=1; }

versions="$(grep -rhoE '\?v=[0-9]+\.[0-9]+\.[0-9]+' src/views public/frontend | sort -u)"
if [ "$(printf '%s\n' "$versions" | wc -l)" -ne 1 ]; then
  echo "FAIL mixed asset versions:" $versions; status=1
fi

if [ -s "$WORK/failed" ]; then
  status=1
  while IFS= read -r name; do
    echo "FAIL $name"
    # The spec reporter repeats every failure below this heading.
    if grep -q 'failing tests:' "$WORK/$name.log"; then
      sed -n '/failing tests:/,$p' "$WORK/$name.log" | grep -v 'node_modules\|node:internal' | head -40
    else
      tail -30 "$WORK/$name.log"
    fi
  done <"$WORK/failed"
fi

total() { cat "$WORK"/*.log 2>/dev/null | sed -n "s/^ℹ $1 //p" | awk '{ n += $1 } END { print n + 0 }'; }
echo "${#files[@]} files: $(total pass) passed, $(total fail) failed, $(total cancelled) cancelled, $(total todo) todo"
# A run without a single passing test proves nothing.
[ "$(total pass)" -gt 0 ] || status=1
if [ "$status" -eq 0 ]; then echo "VERIFY OK (${versions#\?v=})"; else echo "VERIFY FAILED"; fi
exit "$status"
